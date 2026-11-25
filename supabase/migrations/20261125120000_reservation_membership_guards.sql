-- Shared, atomic reservation checks for students and coaches.
begin;

create or replace function public.reserve_class_with_membership(
  target_profile_id uuid,
  target_class_schedule_id uuid,
  target_reservation_date date,
  staff_booking boolean,
  reservation_note text
)
returns public.reservations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  active_membership record;
  class_record public.class_schedule;
  class_starts_at timestamptz;
  spots_left integer;
  new_reservation public.reservations;
  remaining_tokens integer;
  window_days integer := public.kupan_setting_int('reservation_window_days', 7);
  closes_minutes integer := public.kupan_setting_int('reservation_closes_minutes', 15);
  full_daily_limit integer := public.kupan_setting_int('full_daily_limit', 1);
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para reservar.';
  end if;

  if auth.uid() <> target_profile_id and not public.is_coach_or_admin() then
    raise exception 'Solo puedes reservar con tu propio perfil.';
  end if;

  if target_reservation_date is null then
    raise exception 'Selecciona una fecha válida.';
  end if;

  if target_reservation_date < (now() at time zone 'America/Santiago')::date then
    raise exception 'No puedes reservar una clase pasada.';
  end if;

  if target_reservation_date > (now() at time zone 'America/Santiago')::date + window_days then
    raise exception 'Las clases se habilitan con % días de anticipación.', window_days;
  end if;

  select * into class_record
  from public.class_schedule
  where id = target_class_schedule_id and active = true
  for update;

  if class_record.id is null then
    raise exception 'Clase no disponible.';
  end if;

  if extract(isodow from target_reservation_date)::integer <> class_record.day_of_week then
    raise exception 'La fecha no corresponde al día del horario seleccionado.';
  end if;

  class_starts_at := public.kupan_class_starts_at(target_class_schedule_id, target_reservation_date);
  if staff_booking and not public.is_coach_or_admin() then
    raise exception 'Solo coach o admin puede agregar alumnos manualmente.';
  end if;
  if not staff_booking and (class_starts_at is null or now() > class_starts_at - make_interval(mins => closes_minutes)) then
    raise exception 'Las reservas cierran % minutos antes de la clase.', closes_minutes;
  end if;

  if not exists (select 1 from public.profiles where id = target_profile_id and status = 'active') then
    raise exception 'El alumno no está activo.';
  end if;

  -- Lock the balance before checking it: simultaneous classes share the same tokens.
  select m.*, p.is_unlimited into active_membership
  from public.memberships m join public.plans p on p.id = m.plan_id
  where m.profile_id = target_profile_id
    and m.status = 'active' and m.payment_status = 'paid'
    and m.start_date <= (now() at time zone 'America/Santiago')::date
    and least(m.end_date, coalesce(m.expires_at, m.end_date)) >= (now() at time zone 'America/Santiago')::date
  order by m.end_date desc, m.created_at desc
  limit 1 for update of m;

  if active_membership.id is null then
    raise exception 'Necesitas una membresía activa y pagada para reservar.';
  end if;

  if least(active_membership.end_date, coalesce(active_membership.expires_at, active_membership.end_date)) < target_reservation_date
    or active_membership.start_date > target_reservation_date then
    raise exception 'Tu membresía no está vigente para la fecha de esta clase.';
  end if;

  if exists (
    select 1 from public.reservations r
    where r.profile_id = target_profile_id
      and r.class_schedule_id = target_class_schedule_id
      and r.reservation_date = target_reservation_date
      and r.status in ('reserved', 'attended', 'no_show')
  ) then
    raise exception 'Ya tienes una reserva para esta clase.';
  end if;

  if active_membership.is_unlimited is true and (
    select count(*)
    from public.reservations r
    where r.profile_id = target_profile_id
      and r.reservation_date = target_reservation_date
      and (
        r.status in ('reserved', 'attended', 'no_show')
        or (r.status = 'cancelled' and r.cancellation_kind = 'late')
      )
  ) >= full_daily_limit then
    raise exception 'Tu plan Full permite una reserva por día de lunes a viernes.';
  end if;

  select public.available_spots(target_class_schedule_id, target_reservation_date)
  into spots_left;
  if coalesce(spots_left, 0) <= 0 then
    raise exception 'Clase completa. Puedes entrar a la lista de espera.';
  end if;

  remaining_tokens := greatest(coalesce(active_membership.classes_total, 0) - coalesce(active_membership.classes_used, 0), 0);
  if active_membership.is_unlimited is not true then
    if coalesce(remaining_tokens, 0) <= 0 then
      raise exception 'No tienes tokens disponibles. Debes renovar tu plan.';
    end if;

    update public.memberships
    set classes_used = coalesce(classes_used, 0) + 1,
        updated_at = now()
    where id = active_membership.id;
  end if;

  insert into public.reservations (
    profile_id, class_schedule_id, reservation_date, status,
    membership_id, token_charged, token_refunded, cancellation_cutoff_at, notes
  ) values (
    target_profile_id, target_class_schedule_id, target_reservation_date, 'reserved',
    active_membership.id, active_membership.is_unlimited is not true, false,
    class_starts_at - make_interval(mins => public.kupan_setting_int('cancellation_refund_minutes', 45)),
    nullif(trim(reservation_note), '')
  )
  returning * into new_reservation;

  if active_membership.is_unlimited is not true then
    insert into public.membership_token_movements (
      membership_id, profile_id, reservation_id, movement_type,
      quantity, reason, created_by
    ) values (
      active_membership.id, target_profile_id, new_reservation.id, 'charge',
      1, 'Reserva de clase', auth.uid()
    );
  end if;

  return new_reservation;
exception
  when unique_violation then
    raise exception 'Ya tienes una reserva para esta clase.';
end;
$$;

-- Preserve student booking deadlines; staff can add an attendee to an ongoing class.
create or replace function public.reserve_class(
  target_profile_id uuid, target_class_schedule_id uuid, target_reservation_date date
)
returns public.reservations language sql security definer set search_path = public, pg_temp
as $$
  select public.reserve_class_with_membership(target_profile_id, target_class_schedule_id, target_reservation_date, false, null);
$$;
revoke all on function public.reserve_class_with_membership(uuid, uuid, date, boolean, text) from public, anon, authenticated;

create or replace function public.admin_reserve_for_student(
  target_profile_id uuid, target_class_schedule_id uuid, target_reservation_date date,
  allow_without_membership boolean default false, admin_note text default null
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare result public.reservations;
begin
  if auth.uid() is null or not public.is_coach_or_admin() then
    raise exception 'Solo admin o coach activo puede agregar alumnos.';
  end if;
  if allow_without_membership is true then
    raise exception 'No se permite reservar sin una membresía vigente y tokens disponibles.';
  end if;
  result := public.reserve_class_with_membership(target_profile_id, target_class_schedule_id, target_reservation_date, true, admin_note);
  return to_jsonb(result);
end;
$$;

-- Table owners keep INSERT for the SECURITY DEFINER RPC. API roles must use it.
revoke insert on public.reservations from public, authenticated, anon;
revoke all on function public.reserve_class(uuid, uuid, date) from public, anon;
revoke all on function public.admin_reserve_for_student(uuid, uuid, date, boolean, text) from public, anon;
grant execute on function public.reserve_class(uuid, uuid, date) to authenticated;
grant execute on function public.admin_reserve_for_student(uuid, uuid, date, boolean, text) to authenticated;
CREATE OR REPLACE FUNCTION public.get_active_membership(target_profile_id uuid)
 RETURNS TABLE(id uuid, profile_id uuid, plan_id uuid, start_date date, end_date date, status text, notes text, classes_total integer, classes_used integer, expires_at date, payment_status text, payment_provider text, payment_reference text, activated_at timestamp with time zone, auto_activated boolean, plan_name text, is_unlimited boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    m.id,
    m.profile_id,
    m.plan_id,
    m.start_date,
    m.end_date,
    m.status,
    m.notes,
    m.classes_total,
    m.classes_used,
    m.expires_at,
    m.payment_status,
    m.payment_provider,
    m.payment_reference,
    m.activated_at,
    m.auto_activated,
    p.name as plan_name,
    p.is_unlimited
  from public.memberships m
  join public.plans p on p.id = m.plan_id
  where m.profile_id = target_profile_id
    and m.status = 'active'
    and m.start_date <= (now() at time zone 'America/Santiago')::date
    and m.end_date >= (now() at time zone 'America/Santiago')::date
    and coalesce(m.expires_at, m.end_date) >= (now() at time zone 'America/Santiago')::date
    and m.payment_status = 'paid'
    and (auth.uid() = target_profile_id or public.is_admin())
  order by m.end_date desc, m.created_at desc
  limit 1;
$function$;

-- Remove the earlier internal signature if upgrading an existing deployment.
drop function if exists public.reserve_class_with_membership(uuid, uuid, date, boolean);
commit;
