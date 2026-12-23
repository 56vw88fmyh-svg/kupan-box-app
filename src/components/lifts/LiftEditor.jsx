import { useClipUrl } from '../../hooks/useClipUrl.js'
import { useEffect, useRef, useState } from 'react'
import { addLiftPoint, liftMetrics, liftMovements, maxLiftClipBytes, maxLiftPoints, videoMime } from '../../utils/liftAnalysis.js'
import { compressLiftFile, maxLiftClipSeconds } from '../../services/liftVideoMedia.js'
import { LiftMetrics, LiftPlayback, LiftVideo } from './LiftVideo.jsx'
import { LiftPoseReport } from './LiftPoseReport.jsx'
import { LiftRecorder } from './LiftRecorder.jsx'

export function LiftEditor({ onSave, busy, saveError }) {
  const [input, setInput] = useState(null)
  const [movement, setMovement] = useState('snatch')
  const [load, setLoad] = useState('')
  const [clip, setClip] = useState(null)
  const [points, setPoints] = useState([])
  const [markOrder, setMarkOrder] = useState([])
  const [reference, setReference] = useState([])
  const [knownCm, setKnownCm] = useState('')
  const [mode, setMode] = useState(null)
  const [mediaStatus, setMediaStatus] = useState('')
  const [mediaError, setMediaError] = useState('')
  const [optimizing, setOptimizing] = useState(false)
  const [poseJob, setPoseJob] = useState(null)
  const [retry, setRetry] = useState(0)
  const videoRef = useRef(null)
  const mediaTask = useRef(null)
  const attemptId = useRef(null)
  const src = useClipUrl(input?.file)
  const file = input?.file
  const pose = poseJob?.pose ?? null

  const cm = Number(knownCm)
  const calibration = cm >= 1 && cm <= 500 ? { cm, points: reference } : null
  const barAnalysis = { ...clip, points, calibration }
  const metrics = liftMetrics(barAnalysis)
  const analysis = { ...barAnalysis, pose }
  const loadValue = Number(load)
  const canSave = Boolean(clip && (pose || metrics?.duration > 0) && load.trim() !== ''
    && Number.isFinite(loadValue) && loadValue >= 0 && loadValue <= 500)
  const locked = busy || Boolean(attemptId.current)
  const modeLabel = mode === 'path'
    ? 'Pausa el video, marca el centro del disco y avanza a otro instante. Puedes marcar hasta 300 puntos en instantes distintos.'
    : 'Marca dos extremos de una referencia de medida conocida en el mismo plano que la barra.'

  useEffect(() => () => mediaTask.current?.abort(), [])

  useEffect(() => {
    if (!file || !clip) return undefined
    const controller = new window.AbortController()
    setPoseJob({ state: 'loading' })
    import('../../services/analyzeLiftPose.js')
      .then(({ analyzeLiftPose }) => analyzeLiftPose(file, clip.duration, controller.signal, (progress) => {
        if (!controller.signal.aborted) setPoseJob({ state: 'running', progress })
      }))
      .then((pose) => {
        if (!controller.signal.aborted) setPoseJob(pose ? { state: 'ready', pose } : { state: 'not-found' })
      })
      .catch(() => {
        if (!controller.signal.aborted) setPoseJob({ state: 'error' })
      })
    return () => controller.abort()
  }, [file, clip, retry])

  async function acceptFile(next, duration, recorded = false) {
    if (!next || locked) return
    const type = videoMime(next)
    if (!type || !next.size) {
      setMediaError('El archivo está vacío o su formato es incompatible. Elige un video MP4, MOV o WebM.')
      return
    }
    const controller = new window.AbortController()
    mediaTask.current?.abort()
    mediaTask.current = controller
    setMediaError('')
    setInput(null)
    setClip(null)
    setPoseJob(null)
    setPoints([])
    setMarkOrder([])
    setReference([])
    setKnownCm('')
    setMode(null)

    try {
      if (next.size > maxLiftClipBytes) {
        setOptimizing(true)
        setMediaStatus('Video recibido. Optimizando tamaño para guardarlo…')
        const compressed = await compressLiftFile(next, controller.signal,
          (progress) => setMediaStatus(`Optimizando video · ${progress}%`))
        if (controller.signal.aborted) return
        setInput({ ...compressed, optimized: true, recorded })
        setMediaStatus('Video optimizado. Abriendo la vista previa…')
      } else {
        setInput({ file: next, duration, recorded })
        setMediaStatus(recorded ? 'Grabación recibida. Abriendo la vista previa…' : 'Video recibido. Abriendo la vista previa…')
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setMediaStatus('')
        setMediaError(error.message || 'No pudimos preparar el video. Prueba con un clip corto en MP4.')
      }
    } finally {
      if (!controller.signal.aborted) setOptimizing(false)
    }
  }

  function pickFile(event) {
    const next = event.target.files?.[0]
    event.target.value = ''
    if (next) acceptFile(next)
  }

  function pickerCancelled() {
    if (!input) setMediaStatus('No seleccionaste un video. Puedes volver a abrir la cámara o buscar un clip.')
  }

  function mark(point) {
    if (mode === 'reference') {
      setReference((previous) => previous.length === 2 ? [point] : [...previous, point])
      return
    }
    const time = Math.round(point.t * 1000) / 1000
    if (points.length >= maxLiftPoints && !points.some(({ t }) => t === time)) return
    setPoints((previous) => addLiftPoint(previous, point))
    setMarkOrder((previous) => [...previous.filter((t) => t !== time), time])
  }

  function submit(event) {
    event.preventDefault()
    if (!canSave || busy || !file) return
    attemptId.current ??= window.crypto.randomUUID()
    onSave({
      id: attemptId.current,
      movement,
      load_kg: loadValue,
      analysis: { ...analysis, calibration: metrics?.rise != null ? calibration : null },
    }, file)
  }

  return (
    <form className="k-card space-y-4 p-4 sm:p-6" onSubmit={submit}>
      <div>
        <h2 className="text-xl font-black text-white">Nuevo intento</h2>
        <p className="mt-1 text-sm text-white/75">Graba de lado, con la cámara fija y el cuerpo completo en cuadro. Usa un clip de hasta 30 segundos.</p>
      </div>
      <LiftRecorder onClip={acceptFile} disabled={locked || optimizing} />
      <div className="flex flex-wrap gap-2">
        <label className="k-button-secondary relative min-h-11 cursor-pointer focus-within:outline focus-within:outline-2">
          Cámara del teléfono
          <input type="file" className="sr-only" accept="video/*" capture="environment" disabled={locked || optimizing} onChange={pickFile} onCancel={pickerCancelled} />
        </label>
        <label className="k-button-secondary relative min-h-11 cursor-pointer focus-within:outline focus-within:outline-2">
          Subir video
          <input type="file" className="sr-only" accept="video/*,.mov,.mp4,.m4v,.webm" disabled={locked || optimizing} onChange={pickFile} onCancel={pickerCancelled} />
        </label>
      </div>
      {mediaStatus ? <p role="status" className="rounded-lg border border-lime-300/25 bg-black/25 p-3 text-sm font-semibold text-lime-200">{mediaStatus}</p> : null}
      {mediaError ? <p role="alert" className="rounded-lg border border-amber-200/30 p-3 text-sm text-amber-200">{mediaError}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm text-white/75">
          Ejercicio
          <select className="k-input" value={movement} disabled={locked} onChange={(event) => setMovement(event.target.value)}>
            {Object.entries(liftMovements).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm text-white/75">
          Carga total (kg)
          <input className="k-input" type="number" inputMode="decimal" min="0" max="500" step="0.01" required
            disabled={locked} value={load} onChange={(event) => setLoad(event.target.value)} />
        </label>
      </div>

      {src ? (
        <>
          <LiftVideo key={`video-${src}`} src={src} videoRef={videoRef} analysis={analysis} markerMode={mode} onMark={mark}
            disabled={locked || !clip} durationFallback={input.duration}
            onMetadata={(info) => {
              if (info.width && info.height && info.duration >= 0.3 && info.duration <= maxLiftClipSeconds + 0.02) {
                setClip((previous) => previous ?? { ...info, duration: Math.min(info.duration, maxLiftClipSeconds) })
                setMediaStatus(input.recorded ? 'Grabación lista para analizar.'
                  : input.optimized ? 'Video listo. Optimizado para el historial privado.' : 'Video listo para analizar.')
              } else {
                setClip(null)
                setMediaStatus('')
                setMediaError('El video debe durar entre 0,3 y 30 segundos. Recórtalo a un solo intento o graba de nuevo.')
              }
            }}
            onError={() => {
              setClip(null)
              setMediaStatus('')
              setMediaError('Este navegador no pudo reproducir el clip. Prueba con un MP4 o graba desde la app.')
            }} />
          <LiftPlayback key={`playback-${src}`} videoRef={videoRef} duration={clip?.duration ?? 0} disabled={busy} />
        </>
      ) : null}

      {clip ? (
        <>
          <div className="space-y-2 rounded-xl border border-white/15 bg-black/25 p-3">
            <p role="status" className="text-sm font-semibold text-white">
              {poseJob?.state === 'ready' ? 'Análisis automático listo. Reproduce el video para ver el esqueleto en movimiento.'
                : poseJob?.state === 'not-found' ? 'No se detectó el cuerpo con suficiente claridad. Prueba con el cuerpo completo en cuadro y buena luz.'
                  : poseJob?.state === 'error' ? 'No se pudo completar el análisis automático. Reintenta o usa el trazado de barra.'
                    : poseJob?.state === 'running' ? 'Analizando articulaciones…' : 'Preparando el análisis automático…'}
            </p>
            {poseJob?.state === 'running' ? (
              <progress aria-label="Avance del análisis automático" className="block w-full accent-lime-300" max={100} value={poseJob.progress} />
            ) : null}
            {['error', 'not-found'].includes(poseJob?.state) ? (
              <button type="button" className="k-button-secondary min-h-11" disabled={locked} onClick={() => setRetry((value) => value + 1)}>Reintentar análisis</button>
            ) : null}
          </div>

          <LiftPoseReport analysis={analysis} movement={movement} videoRef={videoRef} />
          <details className="space-y-3 rounded-xl border border-white/15 p-3">
            <summary className="min-h-11 cursor-pointer py-2 font-bold text-white">Trayectoria de barra y calibración</summary>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="k-button-secondary min-h-11" aria-pressed={mode === 'path'} disabled={locked}
                onClick={() => setMode(mode === 'path' ? null : 'path')}>Marcar barra</button>
              <button type="button" className="k-button-secondary min-h-11" aria-pressed={mode === 'reference'} disabled={locked}
                onClick={() => { videoRef.current.pause(); setMode(mode === 'reference' ? null : 'reference') }}>Calibrar distancia</button>
            </div>
            {mode ? <p className="text-sm text-white/75">{modeLabel}</p> : null}
            {mode === 'path' ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-lime-200" aria-live="polite">{points.length} puntos de barra · mínimo 3</p>
                <button type="button" className="k-button-secondary min-h-11" disabled={!points.length || locked}
                  onClick={() => {
                    setPoints((previous) => previous.filter(({ t }) => t !== markOrder.at(-1)))
                    setMarkOrder((previous) => previous.slice(0, -1))
                  }}>Deshacer punto</button>
              </div>
            ) : null}
            {mode === 'reference' ? (
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-sm text-white/75">
                  Medida real (cm)
                  <input className="k-input max-w-40" type="number" inputMode="decimal" min="1" max="500" step="0.1"
                    value={knownCm} disabled={locked} onChange={(event) => setKnownCm(event.target.value)} />
                </label>
                <button type="button" className="k-button-secondary min-h-11" disabled={!reference.length || locked}
                  onClick={() => setReference([])}>Borrar referencia</button>
                <p className="w-full text-sm text-amber-200" aria-live="polite">{reference.length} de 2 extremos marcados.</p>
              </div>
            ) : null}
            <LiftMetrics analysis={barAnalysis} />
          </details>
        </>
      ) : null}
      {clip && !canSave ? <p className="text-sm text-white/75">Completa la carga y espera el análisis automático o marca la barra para guardar.</p> : null}
      {saveError ? <p role="alert" className="rounded-lg border border-amber-200/30 p-3 text-sm text-amber-200">{saveError}</p> : null}
      <button type="submit" className="k-button min-h-12" disabled={!canSave || busy}>{busy ? 'Guardando video y análisis…' : 'Guardar intento privado'}</button>
    </form>
  )
}
