-- Run as database owner against the deployed schema. Every data change is rolled back.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
-- Separate statements let STABLE authorization helpers observe the simulated role.
create temporary table kupan_test_coach on commit drop as
select id from public.profiles where status='active' and role in ('student','coach')
  and id <> (select m.profile_id from public.memberships m
    join public.profiles s on s.id=m.profile_id join public.plans p on p.id=m.plan_id
    where s.role='student' and s.status='active' and p.is_unlimited is not true
    order by m.created_at desc,m.id desc limit 1)
order by case when role='coach' then 0 else 1 end,id limit 1;
do $$begin
  perform set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='admin' and status='active' limit 1),true);
end$$;
update public.profiles set role='coach' where id=(select id from kupan_test_coach);
create temporary table kupan_guard_results(check_name text, passed boolean) on commit drop;
do $$
declare
  member public.memberships;
  student_id uuid;
  coach_id uuid;
  schedule_id uuid;
  class_date date;
  today date := (now() at time zone 'America/Santiago')::date;
  actor_id uuid;
  scenario text;
  failure text;
  result public.reservations;
  before_used integer;
  count_admins integer;
  days_left integer;
begin
  select m.* into member from public.memberships m
  join public.profiles s on s.id=m.profile_id
  join public.plans p on p.id=m.plan_id
  where s.role='student' and s.status='active' and p.is_unlimited is not true
  order by m.created_at desc,m.id desc limit 1;
  if member.id is null then raise exception 'No active student with a limited plan available for rollback tests'; end if;
  student_id := member.profile_id;
  select id into coach_id from kupan_test_coach;
  if coach_id is null then raise exception 'No second profile available for rollback coach simulation'; end if;
  select cs.id, d.day::date into schedule_id, class_date
  from public.class_schedule cs
  cross join lateral generate_series(today+1,today+7,interval '1 day') d(day)
  where cs.active and cs.day_of_week=extract(isodow from d.day)::integer
    and public.available_spots(cs.id,d.day::date)>0
    and not exists(select 1 from public.reservations r where r.profile_id=student_id
      and r.class_schedule_id=cs.id and r.reservation_date=d.day::date)
  order by d.day,cs.time limit 1;
  if schedule_id is null then raise exception 'No free future class available for rollback tests'; end if;

  perform 1 from public.memberships where profile_id=student_id order by id for update;

  foreach actor_id in array array[student_id,coach_id] loop
    foreach scenario in array array['expired','no_tokens','unpaid','class_after_expiry','valid'] loop
      -- Each scenario is rolled back through an explicit subtransaction marker.
      begin
        update public.memberships set status='expired' where profile_id=student_id;
        update public.memberships set status='active',payment_status='paid',
          start_date=today-10,end_date=today+10,expires_at=today+10,
          classes_total=4,classes_used=0 where id=member.id;
        if scenario='expired' then
          update public.memberships set end_date=today-1,expires_at=today-1 where id=member.id;
        elsif scenario='no_tokens' then
          update public.memberships set classes_used=classes_total where id=member.id;
        elsif scenario='unpaid' then
          update public.memberships set payment_status='pending' where id=member.id;
        elsif scenario='class_after_expiry' then
          update public.memberships set end_date=today,expires_at=today where id=member.id;
        end if;
        perform set_config('request.jwt.claim.sub',actor_id::text,true);
        failure := null;
        begin
          if actor_id=student_id then
            result := public.reserve_class(student_id,schedule_id,class_date);
          else
            perform public.admin_reserve_for_student(student_id,schedule_id,class_date,false,'Rollback verification');
          end if;
        exception when others then failure := sqlerrm;
        end;
        if scenario='valid' then
          if failure is not null then raise exception 'Valid booking failed: %',failure; end if;
          select classes_used into before_used from public.memberships where id=member.id;
          if before_used<>1 then raise exception 'Valid booking did not consume exactly one token'; end if;
        elsif failure is null then
          raise exception 'Invalid booking unexpectedly succeeded: %',scenario;
        elsif scenario='no_tokens' and failure not ilike '%tokens%' then
          raise exception 'Unexpected error in token scenario: %',failure;
        elsif scenario in ('expired','unpaid') and failure not ilike '%membresía activa%' then
          raise exception 'Unexpected error in membership scenario: %',failure;
        elsif scenario='class_after_expiry' and failure not ilike '%fecha%' then
          raise exception 'Unexpected error in date scenario: %',failure;
        end if;
        raise sqlstate 'Z0001';
      exception when sqlstate 'Z0001' then null;
      end;
      insert into kupan_guard_results values (case when actor_id=student_id then 'student:' else 'coach:' end || scenario,true);
    end loop;
  end loop;

  -- Internal notifications only, and the outer transaction rolls them back.
  select count(*) into count_admins from public.profiles where role='admin' and status='active';
  if count_admins=0 then raise exception 'No active administrator for notification verification'; end if;
  update public.memberships set status='expired' where profile_id=student_id;
  delete from public.notifications where dedupe_key like format('admin-plan:%%:%s:%%',member.id);
  foreach days_left in array array[7,3,1,-1] loop
    update public.memberships set status='active',payment_status='paid',start_date=today-10,
      end_date=today+days_left,expires_at=today+days_left where id=member.id;
    perform public.notify_admin_membership_expirations();
    if (select count(*) from public.notifications where dedupe_key like format('admin-plan:%%:%s:%s:%%',member.id,today+days_left))<>count_admins then
      raise exception 'Missing administrator notification at milestone %',days_left;
    end if;
    perform public.notify_admin_membership_expirations();
    if (select count(*) from public.notifications where dedupe_key like format('admin-plan:%%:%s:%s:%%',member.id,today+days_left))<>count_admins then
      raise exception 'Duplicate administrator notification at milestone %',days_left;
    end if;
    insert into kupan_guard_results values ('notifications:'||days_left,true);
  end loop;
end;
$$;
select * from kupan_guard_results order by check_name;
rollback;
