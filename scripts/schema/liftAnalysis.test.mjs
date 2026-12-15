import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { compactLandmarks, decodeLiftPose, encodeLiftPose, jointAngle, poseAtTime, poseReport, poseWindow } from '../../src/utils/liftPose.js'
import { addLiftPoint, liftMetrics, liftPlaybackWindow, liftProgress } from '../../src/utils/liftAnalysis.js'

const points = [
  { x: 0.5, y: 0.8, t: 0.5 },
  { x: 0.7, y: 0.4, t: 1 },
  { x: 0.6, y: 0.6, t: 2 },
]
const notes = {
  width: 1000, height: 500, duration: 4, points,
  calibration: { cm: 20, points: [{ x: 0.2, y: 0.4 }, { x: 0.2, y: 0.6 }] },
}
const metrics = liftMetrics(notes)
assert.equal(metrics.duration, 1.5)
assert.ok(Math.abs(metrics.rise - 40) < 1e-6)
assert.ok(Math.abs(metrics.horizontal - 40) < 1e-6)
assert.equal(liftMetrics({ ...notes, calibration: null }).rise, null)
assert.equal(liftMetrics({ ...notes, points: points.slice(0, 2) }), null)
assert.deepEqual(addLiftPoint(points, { x: 0.4, y: 0.4, t: 0.9999 }).map(({ t }) => t), [0.5, 1, 2])
assert.equal(addLiftPoint(points, { x: 0.4, y: 0.4, t: 0.9999 })[1].x, 0.4)
const sample = { state: 'ready', movement: 'snatch', load_kg: 55, created_at: '2026-12-14', analysis: notes }
assert.equal(liftProgress([sample, { ...sample, load_kg: 60 }, { ...sample, movement: 'power-snatch' },
  { ...sample, analysis: { ...notes, calibration: null } }], sample, 'rise').length, 1)

const db = new PGlite()
await db.exec(`
create role anon; create role authenticated;
create schema auth; create schema storage;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.profiles(id uuid primary key, full_name text, role text, status text);
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(bucket_id text not null references storage.buckets(id), name text not null, primary key(bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema auth, storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
`)
const migration = readFileSync(new URL('../../supabase/migrations/20261215013000_lift_analysis.sql', import.meta.url), 'utf8')
await db.exec(migration)
await db.exec(migration)
const [student, other, coach, admin, inactive, attempt, second] = Array.from({ length: 7 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`)
await db.query("insert into profiles values ($1,'Atleta','student','active'),($2,'Otro','student','active'),($3,'Coach','coach','active'),($4,'Admin','admin','active'),($5,'Inactivo','coach','inactive')", [student, other, coach, admin, inactive])
const path = `${student}/${attempt}/clip`
const access = async (id, role = 'authenticated') => {
  await db.exec(`set role ${role}`)
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
}
const query = (sql, ...params) => db.query(sql, params)
const upload = (name = path) => query("insert into storage.objects values ('kupan-lift-clips',$1)", name)
const reserve = (id = attempt, analysis = notes) => query("select reserve_lift_attempt($1,'snatch',55,$2)", id, analysis)
const publish = () => query('select publish_lift_attempt($1)', attempt)
const share = (value) => query('select share_lift_attempt($1,$2)', attempt, value)
const remove = (value) => query('select delete_lift_attempt($1,$2)', attempt, value)
const feedback = () => query("select review_lift_attempt($1,'Comentario de prueba')", attempt)
const rows = async (table) => (await db.query(`select * from ${table}`)).rows
async function checkPrivate() {
  assert.equal((await rows('lift_attempts')).length, 0)
  assert.equal((await rows('storage.objects')).length, 0)
}

await access(student)
await assert.rejects(reserve(second, { ...notes, points: [] }), /LIFT_INVALID_ANALYSIS/)
await assert.rejects(() => upload(), /row-level security/)
await reserve()
await reserve()
await assert.rejects(publish, /LIFT_UPLOAD_INCOMPLETE/)
await assert.rejects(() => upload(`${student}/${second}/clip`), /row-level security/)
await upload()
await publish()
await publish()
assert.equal((await rows('lift_attempts')).length, 1)
assert.equal((await rows('storage.objects')).length, 1)
await assert.rejects(() => query('update lift_attempts set coach_feedback = null'), /permission denied/)
await assert.rejects(feedback, /LIFT_ACCESS_REQUIRED/)

for (const actor of [other, coach, admin, inactive]) {
  await access(actor)
  await checkPrivate()
  await assert.rejects(() => share(true), /LIFT_ACCESS_REQUIRED/)
  await assert.rejects(feedback, /LIFT_ACCESS_REQUIRED/)
}
await access(student)
await share(true)
for (const actor of [coach, admin]) {
  await access(actor)
  assert.equal((await rows('lift_attempts')).length, 1)
  assert.equal((await rows('storage.objects')).length, 1)
  await feedback()
  await assert.rejects(() => upload(), /row-level security|duplicate/)
}
for (const actor of [other, inactive]) {
  await access(actor)
  await checkPrivate()
}
await access('', 'anon')
await assert.rejects(() => rows('lift_attempts'), /permission denied/)
await assert.rejects(() => reserve(), /permission denied/)
assert.equal((await rows('storage.objects')).length, 0)
await access(student)
assert.equal((await rows('lift_attempts'))[0].coach_feedback, 'Comentario de prueba')
await share(false)
await access(coach)
await checkPrivate()
await assert.rejects(feedback, /LIFT_ACCESS_REQUIRED/)
await access(student)
await remove(false)
await assert.rejects(() => remove(true), /LIFT_DELETE_INCOMPLETE/)
await query('delete from storage.objects where name = $1', path)
await remove(true)
await remove(true)
await checkPrivate()

for (let index = 0; index < 10; index++) {
  await reserve(`10000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
}
await assert.rejects(reserve, /LIFT_PERSONAL_LIMIT/)
await db.exec('reset role')
assert.deepEqual((await rows('storage.buckets')).map(({ public: isPublic, file_size_limit: limit }) => [isPublic, Number(limit)]), [[false, 6000000]])
const poseMigration = readFileSync(new URL('../../supabase/migrations/20261215150000_automatic_lift_pose.sql', import.meta.url), 'utf8')
await db.exec(poseMigration)
await db.exec(poseMigration)

const left = {
  0: [0.55, 0.10], 7: [0.50, 0.10], 11: [0.50, 0.25], 13: [0.64, 0.25],
  15: [0.64, 0.13], 19: [0.64, 0.10], 23: [0.50, 0.50], 25: [0.60, 0.64],
  27: [0.53, 0.82], 29: [0.50, 0.83], 31: [0.58, 0.85],
}
const frame = (shift) => compactLandmarks(Object.assign([], Object.fromEntries(
  Object.entries(left).map(([id, [x, y]]) => [id, { x: x + shift, y, visibility: 0.95 }]),
)))
const fullyTracked = [frame(0), frame(0.02), frame(0.04), frame(0.06)]
const pose = encodeLiftPose(fullyTracked)
const frames = decodeLiftPose(pose)
assert.equal(pose.data.length, 56 * fullyTracked.length)
assert.equal(frames[0][12], null)
assert.ok(poseAtTime(frames, 0.05)[11].x > frames[0][11].x)
assert.ok(poseAtTime(frames, 0.05)[11].x < frames[1][11].x)
assert.deepEqual(poseWindow(frames), { start: 0, end: 0.3, coverage: 1 })
assert.equal(poseWindow(decodeLiftPose(encodeLiftPose([frame(0), compactLandmarks(), compactLandmarks()]))), null)
assert.equal(jointAngle({ x: 0.4, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.4 }, 800, 400), 90)
const report = poseReport(frames, 800, 400)
assert.equal(report.preferredSide, 'left')
for (const joint of ['ankle', 'knee', 'hip', 'trunk', 'shoulder', 'elbow', 'wrist', 'head']) {
  assert.ok(report.sides.left.metrics[joint], joint)
  assert.equal(report.sides.right.metrics[joint], null)
}
const autoAnalysis = { width: 800, height: 400, duration: 2, points: [], pose }
assert.equal(liftPlaybackWindow(autoAnalysis).end, 0.3)
assert.deepEqual(liftPlaybackWindow(notes), { start: 0.5, end: 2 })
assert.equal(liftProgress([{ ...sample, analysis: autoAnalysis }], sample, 'duration')[0].value, 0.3)
assert.equal(liftProgress([{ ...sample, analysis: autoAnalysis }], sample, 'rise').length, 0)

await access(other)
await assert.rejects(reserve(second, { ...autoAnalysis, pose: { ...pose, data: 'A'.repeat(pose.data.length - 1) } }), /LIFT_INVALID_ANALYSIS/)
await assert.rejects(reserve(second, { ...autoAnalysis, pose: encodeLiftPose(Array(4).fill(compactLandmarks())) }), /LIFT_INVALID_ANALYSIS/)
await assert.rejects(reserve(second, { ...autoAnalysis, duration: 0.1 }), /LIFT_INVALID_ANALYSIS/)
await reserve(second, autoAnalysis)
assert.deepEqual((await rows('lift_attempts'))[0].analysis.pose, pose)
await reserve(attempt, notes)
console.log('Automatic tracking: pose storage, landmark interpolation, joint reports and manual compatibility OK')
await db.close()
console.log('Lift measurement, privacy, explicit sharing, staff feedback, upload retries, quota and deletion: OK')
