import { BarbellIcon } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { gymConfig } from '../config/gymConfig.js'
import { loadPersonalRecords } from '../utils/personalRecords.js'
import { barOptions, calculateBarLoad, loadAmount, plateOptions } from '../utils/loadCalculator.js'
import { formatLoad, formatWeight, weightInKg } from '../utils/weightUnits.js'
import { Button, Dialog, Input } from './ui/index.js'

const percentages = [60, 65, 70, 75, 80, 85, 90, 95, 100]
const selectClass = 'k-input min-h-12 w-full text-base'

function LoadResult({ targetKg, result, bar, displayUnit, onUnitChange }) {
  const otherUnit = displayUnit === 'kg' ? 'lb' : 'kg'

  return (
    <section className="space-y-3 rounded-xl border border-border-default bg-bg-secondary p-4">
      <div className="flex items-center justify-end gap-2" role="group" aria-label="Mostrar carga en">
        {['kg', 'lb'].map((unit) => (
          <Button key={unit} size="sm" variant={unit === displayUnit ? 'primary' : 'secondary'}
            aria-pressed={unit === displayUnit} onClick={() => onUnitChange(unit)}>{unit}</Button>
        ))}
      </div>
      <dl aria-live="polite" className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-xs font-semibold text-text-secondary">Carga objetivo</dt>
          <dd className="text-xl font-black tabular-nums text-white">{formatWeight(targetKg, displayUnit)}</dd>
          <dd className="text-sm tabular-nums text-text-secondary">{formatWeight(targetKg, otherUnit)}</dd>
        </div>
        {result ? (
          <div>
            <dt className="text-xs font-semibold text-text-secondary">Carga en la barra</dt>
            <dd className="text-xl font-black tabular-nums text-kupan-sand">{formatWeight(result.actualKg, displayUnit)}</dd>
            <dd className="text-sm tabular-nums text-text-secondary">{formatWeight(result.actualKg, otherUnit)}</dd>
          </div>
        ) : null}
      </dl>
      {result ? (
        <>
          <p className="text-sm text-text-secondary">
            {result.exact ? 'Carga exacta.' : `Queda ${result.deltaKg < 0.01 ? 'menos de 0,01' : formatLoad(result.deltaKg)} kg por debajo del objetivo.`}
            {' '}Incluye la barra de {formatLoad(bar.weight)} {bar.unit}.
          </p>
          {result.plates.length ? (
            <div className="border-t border-border-default pt-3">
              <h3 className="text-sm font-bold text-white">Discos en cada lado</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {result.plates.map(({ quantity, weight, unit }) => (
                  <li key={`${weight}-${unit}`} className="rounded-lg border border-border-strong bg-bg-card px-3 py-2 font-bold tabular-nums text-white">
                    {quantity} × {formatLoad(weight)} {unit}
                  </li>
                ))}
              </ul>
            </div>
          ) : <p className="text-sm font-bold text-white">Usa la barra sola.</p>}
        </>
      ) : <p className="text-sm font-bold text-kupan-sand">La barra elegida supera la carga objetivo. Selecciona una más liviana.</p>}
    </section>
  )
}

function Calculator({ records, className, variant, size }) {
  const [isOpen, setIsOpen] = useState(false)
  const [savedRecords, setSavedRecords] = useState([])
  const [selectedRecord, setSelectedRecord] = useState('')
  const [maxWeight, setMaxWeight] = useState('')
  const [unit, setUnit] = useState('kg')
  const [displayUnit, setDisplayUnit] = useState(null)
  const [percentage, setPercentage] = useState('')
  const [customPercentage, setCustomPercentage] = useState(false)
  const [barIndex, setBarIndex] = useState(2)
  const [plates, setPlates] = useState(plateOptions)

  useEffect(() => {
    if (!isOpen || records) return undefined
    let active = true
    loadPersonalRecords().then((result) => {
      if (active && result.ok) setSavedRecords(result.records ?? [])
    }).catch(() => { /* Manual entry stays available. */ })
    return () => { active = false }
  }, [isOpen, records])

  const eligibleRecords = (records ?? savedRecords).filter((record) =>
    record.unit === 'kg' && Number(record.value) > 0 && !/^WOD:/i.test(record.movement)
    && (record.reps == null || Number(record.reps) === 1),
  )
  const record = eligibleRecords.find((item) => String(item.id) === selectedRecord)
  const max = record ? Number(record.value) : loadAmount(maxWeight, 2500)
  const percent = loadAmount(percentage, 200)
  const targetKg = max && percent ? weightInKg(max, unit) * (percent / 100) : null
  const bar = barOptions[barIndex]
  const result = useMemo(() => targetKg == null ? null : calculateBarLoad(targetKg, bar, plates), [targetKg, bar, plates])

  function selectRecord(id) {
    const selected = eligibleRecords.find((item) => String(item.id) === id)
    setSelectedRecord(id)
    if (!selected) return
    setUnit('kg')
    setMaxWeight(String(Number(Number(selected.value).toFixed(2))))
  }

  function updatePairs(index, value) {
    const count = Number(value)
    if (!Number.isInteger(count) || count < 0 || count > 20) return
    setPlates((current) => current.map((plate, position) => position === index ? { ...plate, pairs: count } : plate))
  }

  return (
    <>
      <Button className={className} variant={variant} size={size} icon={<BarbellIcon size={21} aria-hidden="true" />} onClick={() => setIsOpen(true)}>
        Calcular carga
      </Button>
      <Dialog isOpen={isOpen} title="Calcular carga" onClose={() => setIsOpen(false)}>
        <div className="space-y-4">
          {eligibleRecords.length ? (
            <label className="grid gap-1 text-sm font-bold text-white">
              Usar un récord guardado
              <select className={selectClass} value={selectedRecord} onChange={(event) => selectRecord(event.target.value)}>
                <option value="">Elige una marca de una repetición</option>
                {eligibleRecords.map((record) => (
                  <option key={record.id} value={record.id}>{record.movement} · {formatLoad(Number(record.value))} kg · {record.record_date}</option>
                ))}
              </select>
            </label>
          ) : null}

          <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-end gap-2">
            <Input label="Tu 1RM" inputMode="decimal" placeholder="Ej. 100" value={maxWeight} onChange={(event) => {
              setSelectedRecord('')
              setMaxWeight(event.target.value)
            }} />
            <select aria-label="Unidad del 1RM" className={selectClass} value={unit} onChange={(event) => {
              setSelectedRecord('')
              setUnit(event.target.value)
            }}>
              <option value="kg">kg</option>
              <option value="lb">lb</option>
            </select>
          </div>
          {maxWeight && max == null ? <p className="text-sm text-kupan-sand">Ingresa un peso mayor que cero y de hasta 2500 {unit}.</p> : null}

          <fieldset className="space-y-2">
            <legend className="text-sm font-bold text-white">Porcentaje indicado por el coach</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {percentages.map((value) => (
                <Button key={value} size="sm" variant={!customPercentage && percent === value ? 'primary' : 'secondary'}
                  aria-pressed={!customPercentage && percent === value} onClick={() => {
                    setCustomPercentage(false)
                    setPercentage(String(value))
                  }}>{value}%</Button>
              ))}
              <Button size="sm" variant={customPercentage ? 'primary' : 'secondary'} aria-pressed={customPercentage} onClick={() => setCustomPercentage(true)}>
                Otro %
              </Button>
            </div>
            {customPercentage ? <Input label="Porcentaje personalizado" inputMode="decimal" placeholder="Ej. 82,5"
              value={percentage} onChange={(event) => setPercentage(event.target.value)}
              error={percentage && percent == null ? 'Ingresa un porcentaje mayor que cero y de hasta 200.' : ''} /> : null}
          </fieldset>

          <label className="grid gap-1 text-sm font-bold text-white">
            Peso de la barra
            <select className={selectClass} value={barIndex} onChange={(event) => setBarIndex(Number(event.target.value))}>
              {barOptions.map(({ weight, unit }, index) => <option value={index} key={`${weight}-${unit}`}>{formatLoad(weight)} {unit}</option>)}
            </select>
          </label>

          {targetKg != null ? <LoadResult targetKg={targetKg} result={result} bar={bar}
            displayUnit={displayUnit ?? unit} onUnitChange={setDisplayUnit} /> : null}

          <details className="rounded-xl border border-border-default px-3">
            <summary className="min-h-12 cursor-pointer py-3 text-sm font-bold text-white">Ajustar discos disponibles</summary>
            <p className="mb-3 text-sm text-text-secondary">Indica cuántos pares tienes de cada peso. Un par equivale a un disco por lado.</p>
            <div className="grid grid-cols-2 gap-3 pb-3 sm:grid-cols-3">
              {plates.map(({ weight, unit, pairs }, index) => (
                <Input key={`${weight}-${unit}`} label={`${formatLoad(weight)} ${unit}`} type="number" inputMode="numeric"
                  min="0" max="20" step="1" value={pairs} onChange={(event) => updatePairs(index, event.target.value)} />
              ))}
            </div>
          </details>
        </div>
      </Dialog>
    </>
  )
}

export function LoadCalculatorButton({ userId, ...props }) {
  if (!userId || gymConfig.id !== 'kupan') return null
  return <Calculator key={userId} {...props} />
}
