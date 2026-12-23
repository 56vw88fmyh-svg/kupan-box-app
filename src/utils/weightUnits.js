const poundsToKilograms = 0.45359237
const formatter = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 })

export function weightInKg(weight, unit) {
  return unit === 'lb' ? weight * poundsToKilograms : weight
}

export function formatLoad(weight) {
  return formatter.format(weight)
}

export function formatWeight(weightKg, unit = 'kg') {
  return `${formatLoad(unit === 'lb' ? weightKg / poundsToKilograms : weightKg)} ${unit}`
}
