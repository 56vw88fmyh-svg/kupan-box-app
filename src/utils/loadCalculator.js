import { weightInKg } from './weightUnits.js'

const tolerance = 1e-8

export const barOptions = [
  { weight: 7.5, unit: 'kg' },
  { weight: 15, unit: 'kg' },
  { weight: 20, unit: 'kg' },
  { weight: 35, unit: 'lb' },
  { weight: 45, unit: 'lb' },
]

export const plateOptions = [
  { weight: 45, unit: 'lb', pairs: 8 },
  { weight: 35, unit: 'lb', pairs: 8 },
  { weight: 25, unit: 'lb', pairs: 8 },
  { weight: 15, unit: 'lb', pairs: 10 },
  { weight: 10, unit: 'lb', pairs: 10 },
  { weight: 2.5, unit: 'kg', pairs: 2 },
  { weight: 2, unit: 'kg', pairs: 2 },
  { weight: 1.5, unit: 'kg', pairs: 2 },
  { weight: 1, unit: 'kg', pairs: 2 },
]

export function loadAmount(value, max) {
  const input = String(value).trim()
  if (!/^\d+(?:[.,]\d*)?$/.test(input)) return null
  const amount = Number(input.replace(',', '.'))
  return amount > 0 && amount <= max ? amount : null
}

function possibleStacks(plates, unit, limitKg) {
  const limit = Math.floor((limitKg + tolerance) / weightInKg(0.01, unit))
  let stacks = new Map([[0, { count: 0, plates: [] }]])

  for (const plate of plates) {
    if (plate.unit !== unit || !plate.pairs) continue
    const weight = Math.round(plate.weight * 100)
    const next = new Map(stacks)

    for (const [sum, stack] of stacks) {
      const maxPairs = Math.min(plate.pairs, Math.floor((limit - sum) / weight))
      for (let quantity = 1; quantity <= maxPairs; quantity++) {
        const total = sum + quantity * weight
        const count = stack.count + quantity
        if ((next.get(total)?.count ?? Infinity) <= count) continue
        next.set(total, { count, plates: [...stack.plates, { weight: plate.weight, unit, quantity }] })
      }
    }
    stacks = next
  }

  return [...stacks].map(([sum, stack]) => ({ ...stack, kg: weightInKg(sum / 100, unit) }))
    .sort((a, b) => a.kg - b.kg)
}

export function calculateBarLoad(targetKg, bar, availablePlates) {
  const barKg = weightInKg(bar.weight, bar.unit)
  if (targetKg < barKg - tolerance) return null

  const perSide = Math.max(0, (targetKg - barKg) / 2)
  const kilos = possibleStacks(availablePlates, 'kg', perSide)
  const pounds = possibleStacks(availablePlates, 'lb', perSide)
  let poundIndex = pounds.length - 1
  let best = { kg: 0, count: 0, plates: [] }

  // Both lists are sorted, so the heaviest usable pound stack can only get lighter.
  for (const kiloStack of kilos) {
    while (poundIndex > 0 && kiloStack.kg + pounds[poundIndex].kg > perSide + tolerance) poundIndex--
    const poundStack = pounds[poundIndex]
    const kg = kiloStack.kg + poundStack.kg
    const count = kiloStack.count + poundStack.count
    if (kg > best.kg + tolerance || (Math.abs(kg - best.kg) <= tolerance && count < best.count)) {
      best = { kg, count, plates: [...kiloStack.plates, ...poundStack.plates] }
    }
  }

  const actualKg = barKg + 2 * best.kg
  const deltaKg = Math.max(0, targetKg - actualKg)
  return {
    actualKg,
    deltaKg,
    exact: deltaKg <= tolerance,
    plates: best.plates.sort((a, b) => weightInKg(b.weight, b.unit) - weightInKg(a.weight, a.unit)),
  }
}
