import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table profiles(id uuid primary key, full_name text, email text, role text, status text);
create table plans(id uuid primary key, name text, is_unlimited boolean);
create table memberships(id uuid primary key, profile_id uuid, plan_id uuid, status text, payment_status text,
 start_date date, end_date date, expires_at date, classes_total int, classes_used int, notes text, payment_provider text, payment_reference text, activated_at timestamptz, auto_activated boolean, created_at timestamptz default now(), updated_at timestamptz);
create table class_schedule(id uuid primary key, active boolean, day_of_week int);
create table reservations(id uuid primary key default gen_random_uuid(), profile_id uuid, class_schedule_id uuid,
 reservation_date date, status text, membership_id uuid, token_charged boolean, token_refunded boolean,
 cancellation_cutoff_at timestamptz, cancellation_kind text, notes text);
create table membership_token_movements(membership_id uuid,profile_id uuid,reservation_id uuid,movement_type text,quantity int,reason text,created_by uuid);
create function is_admin() returns boolean language sql stable as $$select exists(select 1 from profiles where id=auth.uid() and role='admin' and status='active')$$;
create function is_coach_or_admin() returns boolean language sql stable as $$select exists(select 1 from profiles where id=auth.uid() and role in ('admin','coach') and status='active')$$;
create function guard_reservation_update() returns trigger language plpgsql as $$begin
 if old.profile_id<>auth.uid() and not is_admin() then raise exception 'Solo puedes modificar tus propias reservas.'; end if; return new; end$$;
create trigger guard_reservation_update before update on reservations for each row execute function guard_reservation_update();
create function kupan_setting_int(text,int) returns int language sql as $$select $2$$;
create function available_spots(uuid,date) returns int language sql as $$select 12$$;
create function kupan_class_starts_at(uuid,date) returns timestamptz language sql as $$select ($2 + time '23:59') at time zone 'America/Santiago'$$;
`)
await db.exec(readFileSync('supabase/migrations/20261125120000_reservation_membership_guards.sql','utf8'))
// pg_cron is hosted infrastructure. Keep its API in the fixture so the exact migration runs.
await db.exec(`create schema cron; create table cron.job(jobname text primary key,schedule text,command text);
create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1,$2,$3) on conflict(jobname) do update set schedule=$2,command=$3; return 1; end$$;`)
const notificationMigration = readFileSync('supabase/migrations/20261125121000_admin_membership_notifications.sql','utf8').replace('create extension if not exists pg_cron;', '')
await db.exec(notificationMigration)
const ids = Array.from({length:8},(_,i)=>`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`)
const [student,coach,admin,plan,membership,schedule,other,fullPlan] = ids
await db.query(`insert into profiles values ($1,'Alumno','student@example.invalid','student','active'),($2,'Coach','coach@example.invalid','coach','active'),($3,'Admin','admin@example.invalid','admin','active'),($4,'Otro','other@example.invalid','student','active')`,[student,coach,admin,other])
await db.query(`insert into plans values ($1,'Tokens',false),($2,'Full',true)`,[plan,fullPlan])
await db.query(`insert into class_schedule values($1,true,extract(isodow from (now() at time zone 'America/Santiago')::date + 1)::int)`,[schedule])
await db.query(`insert into memberships(id,profile_id,plan_id,status,payment_status,start_date,end_date,expires_at,classes_total,classes_used) values($1,$2,$3,'active','paid',(now() at time zone 'America/Santiago')::date-10,(now() at time zone 'America/Santiago')::date+7,(now() at time zone 'America/Santiago')::date+7,1,0)`,[membership,student,plan])
const actor = id => db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[id])
const reserve = () => db.query(`select public.reserve_class($1,$2,(now() at time zone 'America/Santiago')::date+1)`,[student,schedule])
const manual = (override=false) => db.query(`select public.admin_reserve_for_student($1,$2,(now() at time zone 'America/Santiago')::date+1,$3,'test')`,[student,schedule,override])
const reset = async(changes='') => {
 await db.exec('delete from reservations; delete from membership_token_movements;')
 await db.query(`update memberships set status='active', payment_status='paid',plan_id=$2,classes_used=0,classes_total=1,start_date=(now() at time zone 'America/Santiago')::date-10,end_date=(now() at time zone 'America/Santiago')::date+7,expires_at=(now() at time zone 'America/Santiago')::date+7 where id=$1`,[membership,plan])
 if(changes) await db.exec(`update memberships set ${changes}`)
}
let checks=0
for (const role of [student,coach]) {
 const call=role===student?reserve:manual
 await actor(role)
 for(const [change,error] of [
  ["end_date=(now() at time zone 'America/Santiago')::date-1,expires_at=(now() at time zone 'America/Santiago')::date-1",/membresía activa/],
  ["classes_used=1",/tokens/], ["classes_total=null",/tokens/], ["payment_status='pending'",/membresía activa/],
  ["start_date=(now() at time zone 'America/Santiago')::date+1",/membresía activa/],
  ["end_date=(now() at time zone 'America/Santiago')::date,expires_at=(now() at time zone 'America/Santiago')::date",/fecha/],
 ]) {await reset(change); await assert.rejects(call,error);checks++}
 await reset();await call(); checks++
 if(role===coach) assert.equal((await db.query('select notes from reservations')).rows[0].notes,'test')
 assert.equal((await db.query('select classes_used from memberships')).rows[0].classes_used,1)
 assert.equal((await db.query('select count(*)::int n from membership_token_movements')).rows[0].n,1)
 await reset(`plan_id='${fullPlan}',classes_total=0`);await call();checks++
 assert.equal((await db.query('select classes_used from memberships')).rows[0].classes_used,0)
}
await reset();await actor(other);await assert.rejects(reserve,/propio perfil/);checks++
await actor(admin);await assert.rejects(()=>manual(true),/No se permite/);checks++
await actor('');await assert.rejects(reserve,/iniciar sesión/);checks++
assert.equal((await db.query(`select has_table_privilege('authenticated','reservations','INSERT') allowed`)).rows[0].allowed,false)
assert.equal((await db.query(`select has_function_privilege('authenticated','notify_admin_membership_expirations()','EXECUTE') allowed`)).rows[0].allowed,false)
for(const days of [7,3,1,-1]) {
 await reset(`end_date=(now() at time zone 'America/Santiago')::date+(${days}),expires_at=(now() at time zone 'America/Santiago')::date+(${days})`)
 assert.equal((await db.query('select notify_admin_membership_expirations() n')).rows[0].n,1)
 assert.equal((await db.query('select notify_admin_membership_expirations() n')).rows[0].n,0)
 checks++
}
assert.equal((await db.query('select count(*)::int n from notifications')).rows[0].n,4)
assert.equal((await db.query(`select count(*)::int n from notifications where profile_id=$1`,[admin])).rows[0].n,4)
await reset('end_date=(now() at time zone \'America/Santiago\')::date+2,expires_at=(now() at time zone \'America/Santiago\')::date+2')
assert.equal((await db.query('select notify_admin_membership_expirations() n')).rows[0].n,0)
// A renewal suppresses obsolete warnings even if the old expiration was never notified.
await db.exec('delete from notifications')
await reset("end_date=(now() at time zone 'America/Santiago')::date-1,expires_at=(now() at time zone 'America/Santiago')::date-1")
await db.query(`insert into memberships(id,profile_id,plan_id,status,payment_status,start_date,end_date,expires_at,classes_total,classes_used)
 values(gen_random_uuid(),$1,$2,'active','paid',(now() at time zone 'America/Santiago')::date,(now() at time zone 'America/Santiago')::date+20,(now() at time zone 'America/Santiago')::date+20,4,0)`,[student,plan])
assert.equal((await db.query('select notify_admin_membership_expirations() n')).rows[0].n,0)
checks++
await db.exec(notificationMigration)
assert.equal((await db.query('select count(*)::int n from cron.job')).rows[0].n,1)
await db.close()
console.log(`PostgreSQL reservation and notification checks: ${checks} passed`)
