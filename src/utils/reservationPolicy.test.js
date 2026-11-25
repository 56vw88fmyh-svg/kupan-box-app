import assert from 'node:assert/strict'
import { getCancellationPolicy, getMembershipReservationAccess } from './reservationPolicy.js'

const classDate = '2026-08-11'
const classTime = '20:00'
const makePolicy = (minutesBefore, overrides = {}) => getCancellationPolicy({
  reservationDate: classDate,
  time: classTime,
  now: new Date(new Date('2026-08-11T20:00:00-04:00').getTime() - minutesBefore * 60_000),
  ...overrides,
})

assert.equal(makePolicy(46).kind, 'timely')
assert.equal(makePolicy(46).refundsToken, true)
assert.equal(makePolicy(45).kind, 'timely')
assert.equal(makePolicy(45).refundsToken, true)
assert.equal(makePolicy(44).kind, 'late')
assert.equal(makePolicy(44).refundsToken, false)
assert.equal(makePolicy(-1).kind, 'late')
assert.equal(makePolicy(-1).refundsToken, false)
assert.equal(makePolicy(-1, { actor: 'kupan' }).kind, 'kupan')
assert.equal(makePolicy(-1, { actor: 'kupan' }).refundsToken, true)
assert.equal(makePolicy(46, { tokenCharged: false }).refundsToken, false)
assert.equal(makePolicy(44, { tokenCharged: false }).consumesFullDailyReservation, true)

const validMembership = { status: 'active', payment_status: 'paid', start_date: '2026-11-01', end_date: '2026-11-30', is_unlimited: false }
const access = (overrides = {}) => getMembershipReservationAccess({ membership: validMembership, remainingTokens: 1, now: new Date('2026-11-25T12:00:00-03:00'), ...overrides })
assert.equal(access().canReserve, true)
for (const remainingTokens of [0, -1, null, undefined, NaN, 'unknown']) assert.equal(access({ remainingTokens }).canReserve, false)
for (const changes of [{ end_date: '2026-11-24' }, { expires_at: '2026-11-24' }, { start_date: '2026-11-26' }, { status: 'expired' }, { payment_status: 'pending' }]) {
  assert.equal(access({ membership: { ...validMembership, ...changes } }).canReserve, false)
}
assert.equal(access({ membership: null }).canReserve, false)
assert.equal(access({ reservationDate: '2026-12-01' }).canReserve, false)
assert.equal(access({ reservationDate: '2026-11-30' }).canReserve, true)
assert.equal(access({ membership: { ...validMembership, is_unlimited: true }, remainingTokens: null }).canReserve, true)
assert.equal(access({ membership: { ...validMembership, is_unlimited: true, end_date: '2026-11-24' }, remainingTokens: null }).canReserve, false)
// Chile is still November 24 when UTC has already crossed midnight.
assert.equal(access({ membership: { ...validMembership, end_date: '2026-11-24' }, now: new Date('2026-11-25T02:59:59Z') }).canReserve, true)
assert.equal(access({ membership: { ...validMembership, end_date: '2026-11-24' }, now: new Date('2026-11-25T03:00:00Z') }).canReserve, false)
