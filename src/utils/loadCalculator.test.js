import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateBarLoad, loadAmount } from './loadCalculator.js'
import { formatWeight, weightInKg } from './weightUnits.js'

const kgBar = { weight: 20, unit: 'kg' }
const lbBar = { weight: 35, unit: 'lb' }
const plate = (weight, unit, pairs = 1) => ({ weight, unit, pairs })

test('converts a single source weight and accepts decimal commas', () => {
  assert.equal(formatWeight(weightInKg(255, 'lb')), '115,67 kg')
  assert.equal(formatWeight(weightInKg(225, 'lb'), 'lb'), '225 lb')
  assert.equal(loadAmount('82,5', 200), 82.5)
  assert.equal(loadAmount('201', 200), null)
  assert.equal(loadAmount('50 kg', 200), null)
})

test('finds the closest lower load within the available plate pairs', () => {
  const plates = [plate(15, 'kg'), plate(10, 'kg', 2), plate(5, 'kg', 0)]
  const exact = calculateBarLoad(60, kgBar, plates)
  assert.equal(exact.exact, true)
  assert.deepEqual(exact.plates, [{ weight: 10, unit: 'kg', quantity: 2 }])
  const rounded = calculateBarLoad(61, kgBar, plates)
  assert.equal(rounded.actualKg, 60)
  assert.equal(rounded.deltaKg, 1)
  assert.equal(rounded.exact, false)
})

test('supports mixed plates on a pound bar without overshooting', () => {
  const target = weightInKg(255, 'lb') * 0.8
  const result = calculateBarLoad(target, lbBar, [plate(45, 'lb'), plate(35, 'lb'), plate(2, 'kg')])
  assert.ok(result.actualKg < target)
  assert.equal(formatWeight(result.actualKg), '92,45 kg')
  assert.deepEqual(result.plates, [
    { weight: 45, unit: 'lb', quantity: 1 },
    { weight: 35, unit: 'lb', quantity: 1 },
    { weight: 2, unit: 'kg', quantity: 1 },
  ])
})

test('uses fewer plates when loads match and handles an empty or too-heavy bar', () => {
  const plates = [plate(20, 'kg'), plate(10, 'kg', 2)]
  assert.deepEqual(calculateBarLoad(60, kgBar, plates).plates, [{ weight: 20, unit: 'kg', quantity: 1 }])
  assert.equal(calculateBarLoad(19, kgBar, plates), null)
  assert.deepEqual(calculateBarLoad(20, kgBar, plates), { actualKg: 20, deltaKg: 0, exact: true, plates: [] })
})
