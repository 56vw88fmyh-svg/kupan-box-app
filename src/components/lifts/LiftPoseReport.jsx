import { useMemo, useState } from 'react'
import { formatLiftNumber, liftMovements } from '../../utils/liftAnalysis.js'
import { liftCoachReport, markedBarSpeed } from '../../utils/liftCoaching.js'
import { decodeLiftPose, poseMetricNames, poseReport } from '../../utils/liftPose.js'

const integer = (value) => Math.round(value)

export function LiftPoseReport({ analysis, movement, videoRef }) {
  const frames = useMemo(() => decodeLiftPose(analysis.pose), [analysis.pose])
  const report = useMemo(() => poseReport(frames, analysis.width, analysis.height),
    [frames, analysis.width, analysis.height])
  const [side, setSide] = useState(null)
  const coachingBySide = useMemo(() => ({
    left: liftCoachReport(frames, analysis, movement, 'left'),
    right: liftCoachReport(frames, analysis, movement, 'right'),
  }), [frames, analysis, movement])
  const preferredSide = report?.preferredSide
  const otherSide = preferredSide === 'left' ? 'right' : 'left'
  const activeSide = side ?? (coachingBySide[preferredSide] || !coachingBySide[otherSide] ? preferredSide : otherSide)
  const coaching = coachingBySide[activeSide]
  const barSpeed = markedBarSpeed(analysis)
  if (!report) {
    return analysis.points?.length >= 3 ? (
      <section className="rounded-xl border border-white/15 bg-black/25 p-3 sm:p-5">
        <h3 className="text-lg font-black text-white">Análisis técnico · {liftMovements[movement]}</h3>
        {barSpeed ? (
          <>
            <p className="mt-2 text-sm text-white/75">Velocidad vertical media de la barra en el ascenso marcado</p>
            <p className="font-bold text-lime-200">{formatLiftNumber(barSpeed.value)} m/s</p>
          </>
        ) : null}
        <p className="mt-2 text-sm text-white/75">Para obtener observaciones sobre las articulaciones y las fases, carga el video con seguimiento corporal automático.</p>
      </section>
    ) : null
  }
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
          <h3 className="text-lg font-black text-white">Análisis técnico · {liftMovements[movement]}</h3>
          <p className="text-sm text-white/75">
            Seguimiento corporal en {integer(report.tracking.coverage * 100)}% del clip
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
        Orientación automática de halterofilia basada en el movimiento observado. Confirma las observaciones con el video y tu coach.
      </p>
      {coaching ? (
        <>
          <section className="space-y-2">
            <h4 className="font-bold text-white">Qué mejorar en tu próximo intento</h4>
            {coaching.findings.length ? coaching.findings.map((finding) => (
              <article className="space-y-2 rounded-lg border border-amber-200/25 bg-amber-200/5 p-3" key={finding.title}>
                <h5 className="font-bold text-amber-200">{finding.title}</h5>
                <p className="text-sm text-white/80">{finding.detail}</p>
                <p className="text-sm font-semibold text-white">{finding.tip}</p>
                <button type="button" className="k-button-secondary min-h-11" onClick={() => jump(finding.time)}>
                  Revisar en {formatLiftNumber(finding.time)} s
                </button>
              </article>
            )) : (
              <p className="text-sm text-white/75">No se detectan señales claras de los errores evaluados. Revisa la trayectoria de la barra y la ejecución con tu coach.</p>
            )}
            {coaching.positives.map((finding) => (
              <article className="rounded-lg border border-lime-200/20 bg-lime-200/5 p-3" key={finding.title}>
                <h5 className="font-bold text-lime-200">{finding.title}</h5>
                <p className="mt-1 text-sm text-white/80">{finding.detail}</p>
              </article>
            ))}
          </section>
          <section className="space-y-2">
            <h4 className="font-bold text-white">Velocidad y rangos del impulso</h4>
            <dl className="grid grid-cols-2 gap-2">
              {[
                ['Tiempo de impulso', `${formatLiftNumber(coaching.speed.driveSeconds)} s`],
                ['Tiempo hasta la recepción', coaching.speed.receptionSeconds == null ? 'Sin confirmar' : `${formatLiftNumber(coaching.speed.receptionSeconds)} s`],
                ['Velocidad angular de rodilla', coaching.speed.knee == null ? 'Sin datos' : `${integer(coaching.speed.knee)} °/s`],
                ['Velocidad angular de cadera', coaching.speed.hip == null ? 'Sin datos' : `${integer(coaching.speed.hip)} °/s`],
                ['Cambio angular de rodilla', `${coaching.range.knee}°`],
                ['Cambio angular de cadera', `${coaching.range.hip}°`],
                ['Flexión de rodilla en recepción', coaching.range.receptionKnee == null ? 'Sin datos' : `${coaching.range.receptionKnee}°`],
                ['Flexión de cadera en recepción', coaching.range.receptionHip == null ? 'Sin datos' : `${coaching.range.receptionHip}°`],
              ].map(([label, value]) => (
                <div className="min-w-0 rounded-lg border border-white/10 bg-black/20 p-3" key={label}>
                  <dt className="text-xs font-medium text-white/75 sm:text-sm">{label}</dt>
                  <dd className="mt-1 font-bold tabular-nums text-lime-200">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-white/70">Velocidades máximas de extensión estimadas en intervalos de 0,2 s para un video a velocidad real. Los cambios articulares se midieron entre el inicio y la mayor extensión detectada. La recepción se compara con ese instante.</p>
          </section>
          <section className="space-y-2">
            <h4 className="font-bold text-white">Revisión por fase</h4>
            <ul className="space-y-2">
              {coaching.phases.map((phase) => (
                <li className="rounded-lg border border-white/10 p-3" key={phase.label}>
                  <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-bold text-white" onClick={() => jump(phase.time)}>
                    <span>{phase.label}</span>
                    <span className="shrink-0 text-sm tabular-nums text-lime-200">{formatLiftNumber(phase.time)} s ›</span>
                  </button>
                  <p className="text-sm tabular-nums text-white/75">{phase.detail}</p>
                  <p className="mt-1 text-sm text-white">{phase.cue}</p>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <div className="rounded-lg border border-amber-200/25 bg-amber-200/5 p-3 text-sm text-white/80">
          <p className="font-bold text-amber-200">Fases del levantamiento sin confirmar</p>
          <p className="mt-1">Para identificar posibles errores de {liftMovements[movement]}, necesitamos ver la salida, el impulso y la llegada de la barra con las articulaciones visibles. Graba de lado, a velocidad real, con la cámara fija y un intento completo, o cambia al otro lado del atleta.</p>
        </div>
      )}
      <div className="rounded-lg border border-white/10 p-3">
        <p className="text-sm font-semibold text-white">Velocidad vertical de la barra</p>
        {barSpeed ? (
          <>
            <p className="mt-1 font-bold text-lime-200">{formatLiftNumber(barSpeed.value)} m/s</p>
            <p className="text-xs text-white/75">Media del ascenso entre el primer punto y el punto más alto marcados ({formatLiftNumber(barSpeed.elapsed)} s), según la calibración.</p>
          </>
        ) : (
          <p className="mt-1 text-sm text-white/75">Para calcularla, marca la trayectoria de la barra y calibra una distancia conocida en el plano de la barra.</p>
        )}
      </div>
      <details className="space-y-3 rounded-lg border border-white/10 p-3">
        <summary className="cursor-pointer py-2 font-bold text-white">Ver rangos articulares y postura del clip</summary>
        <p className="text-sm text-white/75">
          Ángulos proyectados en 2D. El tronco y la cabeza se miden respecto de la vertical. Los rangos abarcan el clip completo.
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
      </details>
    </section>
  )
}
