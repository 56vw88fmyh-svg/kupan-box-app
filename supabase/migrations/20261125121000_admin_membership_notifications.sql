-- In-app notifications, generated independently of administrator logins.
begin;
create extension if not exists pg_cron;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  message text not null,
  type text not null,
  dedupe_key text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.notifications
  add column if not exists dedupe_key text;

alter table public.notifications
  drop constraint if exists notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check check (type in (
    'plan_expiring',
    'low_tokens',
    'reservation_confirmed',
    'class_reminder',
    'birthday',
    'news'
  ));

create unique index if not exists notifications_dedupe_key_idx
  on public.notifications(dedupe_key)
  where dedupe_key is not null;

create index if not exists notifications_profile_created_idx
  on public.notifications(profile_id, created_at desc);

create index if not exists notifications_profile_unread_idx
  on public.notifications(profile_id, read)
  where read = false;

alter table public.notifications enable row level security;

drop policy if exists "Users read own notifications or admin" on public.notifications;
create policy "Users read own notifications or admin"
on public.notifications
for select
to authenticated
using (profile_id = auth.uid() or public.is_admin());

drop policy if exists "Users mark own notifications read" on public.notifications;
create policy "Users mark own notifications read"
on public.notifications
for update
to authenticated
using (profile_id = auth.uid() or public.is_admin())
with check (profile_id = auth.uid() or public.is_admin());

drop policy if exists "Admins create notifications" on public.notifications;
create policy "Admins create notifications"
on public.notifications
for insert
to authenticated
with check (public.is_admin());

drop policy if exists "Admins delete notifications" on public.notifications;
create policy "Admins delete notifications"
on public.notifications
for delete
to authenticated
using (public.is_admin());

grant select, update, insert, delete on public.notifications to authenticated;



create or replace function public.notify_admin_membership_expirations()
returns integer language plpgsql security definer set search_path = public, pg_temp
as $$
declare inserted_count integer;
begin
  insert into public.notifications(profile_id, title, message, type, dedupe_key)
  select a.id,
    case when d.days_left < 0 then 'Plan vencido' else format('Plan por vencer en %s día(s)', d.days_left) end,
    format('%s (%s): el plan %s %s el %s.', coalesce(s.full_name, 'Alumno'), s.email,
      p.name, case when d.days_left < 0 then 'venció' else 'vence' end, to_char(d.ends_on, 'DD/MM/YYYY')),
    'plan_expiring',
    format('admin-plan:%s:%s:%s:%s', a.id, m.id, d.ends_on,
      case when d.days_left < 0 then 'expired' else d.days_left::text end)
  from public.memberships m
  join public.profiles s on s.id = m.profile_id
  join public.plans p on p.id = m.plan_id
  cross join public.profiles a
  cross join lateral (select least(m.end_date, coalesce(m.expires_at, m.end_date)) as ends_on) e
  cross join lateral (select e.ends_on, e.ends_on - (now() at time zone 'America/Santiago')::date as days_left) d
  where a.role = 'admin' and a.status = 'active'
    and s.role = 'student'
    and m.payment_status = 'paid' and m.status in ('active', 'expired')
    and (d.days_left in (7, 3, 1) or d.days_left < 0)
    -- Do not send obsolete expiration alerts after a renewal.
    and not exists (
      select 1 from public.memberships renewal
      where renewal.profile_id = m.profile_id and renewal.id <> m.id
        and renewal.status = 'active' and renewal.payment_status = 'paid'
        and renewal.start_date <= (now() at time zone 'America/Santiago')::date
        and least(renewal.end_date, coalesce(renewal.expires_at, renewal.end_date)) > d.ends_on
        and renewal.end_date >= (now() at time zone 'America/Santiago')::date
    )
  on conflict (dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;
revoke all on function public.notify_admin_membership_expirations() from public, anon, authenticated;

-- Hourly retries cross Chile's midnight even when daylight saving changes.
-- Dedupe keys make retries safe and expiry catches up after an outage.
select cron.schedule('kupan-admin-membership-expirations', '5 * * * *',
  'select public.notify_admin_membership_expirations();');
commit;
