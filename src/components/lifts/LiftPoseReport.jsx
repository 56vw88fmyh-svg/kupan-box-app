import { useMemo, useState } from 'react'
import { formatLiftNumber } from '../../utils/liftAnalysis.js'
import { decodeLiftPose, poseMetricNames, poseReport } from '../../utils/liftPose.js'

const integer = (value) => Math.round(value)

export function LiftPoseReport({ analysis, videoRef }) {
  const report = useMemo(() => poseReport(decodeLiftPose(analysis.pose), analysis.width, analysis.height),
    [analysis.pose, analysis.width, analysis.height])
  const [side, setSide] = useState(null)
  if (!report) return null
  const activeSide = side ?? report.preferredSide
  const { metrics } = report.sides[activeSide]
  const moments = [
    ['Mayor flexión de rodilla', metrics.knee?.min],
    ['Mayor flexión de cadera', metrics.hip?.min],
    ['Mayor extensión del codo', metrics.elbow?.max],
  ].filter(([, sample]) => sample)

  function jump(time) {
    if (!videoRef.current) return
    videoRef.current.pause()
    videoRef.current.currentTime = time
    videoRef.current.scrollIntoView({ block: 'nearest' })
  }

  return (
    <section className="space-y-4 rounded-xl border border-white/15 bg-black/25 p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-black text-white">Informe de movimiento</h3>
          <p className="text-sm text-white/75">
            Seguimiento corporal en {integer(report.tracking.coverage * 100)}% del clip ·
            tramo visible de {formatLiftNumber(report.tracking.start)} a {formatLiftNumber(report.tracking.end)} s
          </p>
        </div>
        <label className="grid gap-1 text-sm text-white/75">
          Lado del atleta
          <select className="k-input" value={activeSide} onChange={(event) => setSide(event.target.value)}>
            <option value="left">Izquierdo</option>
            <option value="right">Derecho</option>
          </select>
        </label>
      </div>
      <p className="text-sm text-white/75">
        Los ángulos son estimaciones 2D según la vista de la cámara. El tronco y la cabeza se miden respecto de la vertical.
      </p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {Object.entries(poseMetricNames).map(([key, label]) => {
          const metric = metrics[key]
          return (
            <div className="min-w-0 rounded-lg border border-white/10 bg-black/20 p-3" key={key}>
              <dt className="text-sm font-semibold text-white">{label}</dt>
              <dd>
                {metric ? (
                  <>
                    <p className="mt-1 font-bold tabular-nums text-lime-200">
                      {integer(metric.min.value)}°–{integer(metric.max.value)}°
                      <span className="ml-2 text-xs font-normal text-white/75">{integer(metric.coverage * 100)}% visible</span>
                    </p>
                    <div className="relative mt-2 h-1.5 rounded bg-white/10" aria-hidden="true">
                      <div className="absolute h-full min-w-px rounded bg-lime-300" style={{
                        left: `${metric.min.value / 1.8}%`,
                        width: `${(metric.max.value - metric.min.value) / 1.8}%`,
                      }} />
                    </div>
                  </>
                ) : <p className="mt-1 text-sm text-white/65">Visibilidad insuficiente</p>}
              </dd>
            </div>
          )
        })}
      </dl>
      {moments.length ? (
        <div>
          <h4 className="mb-2 text-sm font-bold text-white">Momentos para revisar</h4>
          <ul className="flex flex-wrap gap-2">
            {moments.map(([label, sample]) => (
              <li key={label}>
                <button type="button" className="k-button-secondary min-h-11" onClick={() => jump(sample.time)}>
                  {label} · {formatLiftNumber(sample.time)} s
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
