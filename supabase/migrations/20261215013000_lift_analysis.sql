begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kupan-lift-clips', 'kupan-lift-clips', false, 6000000, array['video/mp4','video/quicktime','video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.lift_attempts (
  id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  athlete_name text not null,
  movement text not null check (movement in ('snatch','power-snatch','hang-snatch','hang-power-snatch','clean','power-clean','hang-clean','hang-power-clean','jerk')),
  load_kg numeric(6,2) not null check (load_kg between 0 and 500),
  analysis jsonb not null check (jsonb_typeof(analysis) = 'object' and octet_length(analysis::text) <= 40000),
  state text not null default 'draft' check (state in ('draft','ready','deleting')),
  shared_with_coach boolean not null default false,
  coach_feedback text check (length(coach_feedback) <= 1000),
  feedback_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists lift_attempts_by_athlete on public.lift_attempts (profile_id, created_at desc);
alter table public.lift_attempts enable row level security;
revoke all on public.lift_attempts from public, anon, authenticated;
grant select on public.lift_attempts to authenticated;

create or replace function public.lift_member_role()
returns text language sql stable security definer set search_path = '' as $$
  select role::text from public.profiles where id = auth.uid() and status = 'active'
$$;

drop policy if exists lift_read_attempts on public.lift_attempts;
create policy lift_read_attempts on public.lift_attempts for select to authenticated using (
  (select public.lift_member_role()) is not null
  and (
    profile_id = (select auth.uid())
    or (state = 'ready' and shared_with_coach and (select public.lift_member_role()) in ('coach','admin'))
  )
);

drop policy if exists lift_upload_clip on storage.objects;
create policy lift_upload_clip on storage.objects for insert to authenticated with check (
  bucket_id = 'kupan-lift-clips' and exists (
    select 1 from public.lift_attempts a
    where a.profile_id = (select auth.uid()) and a.state = 'draft'
      and name = a.profile_id::text || '/' || a.id::text || '/clip'
  )
);

drop policy if exists lift_read_clip on storage.objects;
create policy lift_read_clip on storage.objects for select to authenticated using (
  bucket_id = 'kupan-lift-clips' and exists (
    select 1 from public.lift_attempts a
    where name = a.profile_id::text || '/' || a.id::text || '/clip'
  )
);

drop policy if exists lift_delete_clip on storage.objects;
create policy lift_delete_clip on storage.objects for delete to authenticated using (
  bucket_id = 'kupan-lift-clips' and exists (
    select 1 from public.lift_attempts a
    where a.profile_id = (select auth.uid()) and a.state = 'deleting'
      and name = a.profile_id::text || '/' || a.id::text || '/clip'
  )
);

create or replace function public.valid_lift_analysis(measurement jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  point jsonb;
  previous_time numeric := -1;
  video_duration numeric;
  reference jsonb := measurement->'calibration';
begin
  if jsonb_typeof(measurement) is distinct from 'object'
    or octet_length(measurement::text) > 40000
    or jsonb_typeof(measurement->'width') is distinct from 'number'
    or jsonb_typeof(measurement->'height') is distinct from 'number'
    or jsonb_typeof(measurement->'duration') is distinct from 'number'
    or jsonb_typeof(measurement->'points') is distinct from 'array'
  then return false; end if;

  video_duration := (measurement->>'duration')::numeric;
  if video_duration <= 0 or video_duration > 30
    or (measurement->>'width')::numeric not between 1 and 8192
    or (measurement->>'height')::numeric not between 1 and 8192
    or jsonb_array_length(measurement->'points') not between 3 and 300
  then return false; end if;

  for point in select value from jsonb_array_elements(measurement->'points') loop
    if jsonb_typeof(point->'x') is distinct from 'number'
      or jsonb_typeof(point->'y') is distinct from 'number'
      or jsonb_typeof(point->'t') is distinct from 'number'
    then return false; end if;
    if (point->>'x')::numeric not between 0 and 1 or (point->>'y')::numeric not between 0 and 1
      or (point->>'t')::numeric < 0 or (point->>'t')::numeric > video_duration + 0.001
      or (point->>'t')::numeric <= previous_time
    then return false; end if;
    previous_time := (point->>'t')::numeric;
  end loop;

  if reference is null or reference = 'null'::jsonb then return true; end if;
  if jsonb_typeof(reference->'cm') is distinct from 'number'
    or jsonb_typeof(reference->'points') is distinct from 'array'
  then return false; end if;
  if (reference->>'cm')::numeric not between 1 and 500 or jsonb_array_length(reference->'points') <> 2
  then return false; end if;

  for point in select value from jsonb_array_elements(reference->'points') loop
    if jsonb_typeof(point->'x') is distinct from 'number' or jsonb_typeof(point->'y') is distinct from 'number'
    then return false; end if;
    if (point->>'x')::numeric not between 0 and 1 or (point->>'y')::numeric not between 0 and 1
    then return false; end if;
  end loop;
  return true;
end
$$;

revoke all on function public.valid_lift_analysis(jsonb) from public, anon, authenticated;

create or replace function public.reserve_lift_attempt(attempt_id uuid, exercise text, weight_kg numeric, measurement jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  athlete uuid := auth.uid();
  athlete_label text;
begin
  if public.lift_member_role() is null then
    raise exception 'LIFT_ACCESS_REQUIRED';
  end if;

  if not public.valid_lift_analysis(measurement) then
    raise exception 'LIFT_INVALID_ANALYSIS';
  end if;

  -- Reserve one slot per object before Storage accepts an upload.
  perform pg_catalog.pg_advisory_xact_lock(694785632);
  if exists (select 1 from public.lift_attempts where id = attempt_id and profile_id = athlete and state in ('draft','ready')) then
    return;
  end if;
  if (select count(*) from public.lift_attempts where profile_id = athlete) >= 10 then
    raise exception 'LIFT_PERSONAL_LIMIT';
  end if;
  if (
    (select count(*) from public.lift_attempts) +
    (select count(*) from storage.objects o where o.bucket_id = 'kupan-lift-clips' and not exists (
      select 1 from public.lift_attempts a where o.name = a.profile_id::text || '/' || a.id::text || '/clip'
    ))
  ) >= 100 then
    raise exception 'LIFT_STORAGE_LIMIT';
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Atleta KUPAN') into athlete_label from public.profiles where id = athlete;
  insert into public.lift_attempts (id, profile_id, athlete_name, movement, load_kg, analysis)
  values (attempt_id, athlete, athlete_label, exercise, weight_kg, measurement);
end
$$;

create or replace function public.publish_lift_attempt(attempt_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.lift_attempts a set state = 'ready'
  where a.id = attempt_id and a.profile_id = auth.uid() and public.lift_member_role() is not null
    and a.state in ('draft','ready')
    and exists (
      select 1 from storage.objects o where o.bucket_id = 'kupan-lift-clips'
        and o.name = a.profile_id::text || '/' || a.id::text || '/clip'
    );
  if not found then raise exception 'LIFT_UPLOAD_INCOMPLETE'; end if;
end
$$;

create or replace function public.share_lift_attempt(attempt_id uuid, share boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.lift_attempts set shared_with_coach = share
  where id = attempt_id and profile_id = auth.uid() and public.lift_member_role() is not null and state = 'ready';
  if not found then raise exception 'LIFT_ACCESS_REQUIRED'; end if;
end
$$;

create or replace function public.review_lift_attempt(attempt_id uuid, feedback text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.lift_attempts set coach_feedback = btrim(feedback), feedback_at = now()
  where id = attempt_id and state = 'ready' and shared_with_coach
    and public.lift_member_role() in ('admin','coach') and nullif(btrim(feedback),'') is not null;
  if not found then raise exception 'LIFT_ACCESS_REQUIRED'; end if;
end
$$;

create or replace function public.delete_lift_attempt(attempt_id uuid, finished boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.lift_member_role() is null then raise exception 'LIFT_ACCESS_REQUIRED'; end if;
  if finished then
    delete from public.lift_attempts a
    where a.id = attempt_id and a.profile_id = auth.uid() and a.state = 'deleting'
      and not exists (
        select 1 from storage.objects o where o.bucket_id = 'kupan-lift-clips'
          and o.name = a.profile_id::text || '/' || a.id::text || '/clip'
      );
    if not found and exists (select 1 from public.lift_attempts where id = attempt_id and profile_id = auth.uid())
      then raise exception 'LIFT_DELETE_INCOMPLETE'; end if;
  else
    update public.lift_attempts set state = 'deleting', shared_with_coach = false
    where id = attempt_id and profile_id = auth.uid();
  end if;
end
$$;

revoke all on function public.lift_member_role(), public.reserve_lift_attempt(uuid,text,numeric,jsonb), public.publish_lift_attempt(uuid), public.share_lift_attempt(uuid,boolean), public.review_lift_attempt(uuid,text), public.delete_lift_attempt(uuid,boolean) from public, anon;
grant execute on function public.lift_member_role(), public.reserve_lift_attempt(uuid,text,numeric,jsonb), public.publish_lift_attempt(uuid), public.share_lift_attempt(uuid,boolean), public.review_lift_attempt(uuid,text), public.delete_lift_attempt(uuid,boolean) to authenticated;

commit;
