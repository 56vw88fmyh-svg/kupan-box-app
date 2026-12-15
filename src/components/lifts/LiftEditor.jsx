import { useClipUrl } from '../../hooks/useClipUrl.js'
import { useRef, useState } from 'react'
import { addLiftPoint, liftMetrics, liftMovements, maxLiftClipBytes, maxLiftPoints, videoMime } from '../../utils/liftAnalysis.js'
import { LiftMetrics, LiftPlayback, LiftVideo } from './LiftVideo.jsx'

export function LiftEditor({ onSave, busy }) {
  const [file, setFile] = useState(null)
  const [movement, setMovement] = useState('snatch')
  const [load, setLoad] = useState('')
  const [clip, setClip] = useState(null)
  const [points, setPoints] = useState([])
  const [markOrder, setMarkOrder] = useState([])
  const [reference, setReference] = useState([])
  const [knownCm, setKnownCm] = useState('')
  const [mode, setMode] = useState('path')
  const [message, setMessage] = useState('')
  const videoRef = useRef(null)
  const attemptId = useRef(null)
  const src = useClipUrl(file)

  const cm = Number(knownCm)
  const calibration = cm >= 1 && cm <= 500 ? { cm, points: reference } : null
  const analysis = { ...clip, points, calibration }
  const metrics = liftMetrics(analysis)
  const loadValue = Number(load)
  const canSave = metrics?.duration > 0 && load !== '' && Number.isFinite(loadValue) && loadValue >= 0 && loadValue <= 500
  const modeLabel = mode === 'path'
    ? 'Pausa el video y toca el centro del disco. Marca el inicio, varios puntos intermedios y el final.'
    : 'Con el video pausado, marca dos extremos de una referencia de medida conocida en el mismo plano que la barra.'

  function pickFile(event) {
    const next = event.target.files?.[0]
    event.target.value = ''
    if (!next) return
    if (!videoMime(next) || next.size === 0 || next.size > maxLiftClipBytes) {
      setMessage('Elige un video MP4, MOV o WebM de hasta 6 MB. Recorta la toma alrededor de un solo intento si supera ese tamaño.')
      return
    }
    setMessage('')
    setClip(null)
    setPoints([])
    setMarkOrder([])
    setReference([])
    setMode('path')
    attemptId.current = null
    setFile(next)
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
      analysis: { ...analysis, calibration: metrics.rise !== null ? calibration : null },
    }, file)
  }

  return (
    <form className="k-card space-y-4 p-4 sm:p-6" onSubmit={submit}>
      <h2 className="text-xl font-black text-white">Nuevo intento</h2>
      <p className="text-sm text-white/75">Graba de lado con la cámara fija y el disco visible durante todo el levantamiento. Usa un clip corto de hasta 6 MB.</p>
      <div className="flex flex-wrap gap-2">
        <label className="k-button-secondary relative min-h-11 cursor-pointer focus-within:outline focus-within:outline-2">
          Grabar video
          <input type="file" className="sr-only" accept="video/*" capture="environment" disabled={busy || Boolean(attemptId.current)} onChange={pickFile} />
        </label>
        <label className="k-button-secondary relative min-h-11 cursor-pointer focus-within:outline focus-within:outline-2">
          Subir video
          <input type="file" className="sr-only" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4,.m4v,.webm" disabled={busy || Boolean(attemptId.current)} onChange={pickFile} />
        </label>
      </div>
      {message ? <p role="alert" className="text-sm text-amber-200">{message}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm text-white/75">
          Ejercicio
          <select className="k-input" value={movement} disabled={busy || Boolean(attemptId.current)} onChange={(event) => setMovement(event.target.value)}>
            {Object.entries(liftMovements).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm text-white/75">
          Carga total (kg)
          <input className="k-input" type="number" inputMode="decimal" min="0" max="500" step="0.01" required
            disabled={busy || Boolean(attemptId.current)} value={load} onChange={(event) => setLoad(event.target.value)} />
        </label>
      </div>
      {src ? (
        <>
          <LiftVideo key={src} src={src} videoRef={videoRef} analysis={analysis} markerMode={mode} onMark={mark}
            disabled={busy || Boolean(attemptId.current) || !clip}
            onMetadata={(info) => {
              if (info.width && info.height && Number.isFinite(info.duration) && info.duration > 0 && info.duration <= 30) setClip(info)
              else setMessage('Usa un clip de video de hasta 30 segundos.')
            }}
            onError={() => { setClip(null); setMessage('Este navegador no pudo reproducir el clip. Prueba con un MP4 en H.264.') }} />
          <LiftPlayback key={src} videoRef={videoRef} duration={clip?.duration ?? 0} disabled={busy} />
        </>
      ) : null}
      {clip ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="k-button-secondary min-h-11" aria-pressed={mode === 'path'} disabled={busy || Boolean(attemptId.current)}
              onClick={() => setMode('path')}>Marcar trayectoria</button>
            <button type="button" className="k-button-secondary min-h-11" aria-pressed={mode === 'reference'} disabled={busy || Boolean(attemptId.current)}
              onClick={() => { videoRef.current.pause(); setMode('reference') }}>Calibrar distancia</button>
          </div>
          <p className="text-sm text-white/75">{modeLabel}</p>
          {mode === 'path' ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-lime-200" aria-live="polite">{points.length} puntos marcados · mínimo 3</p>
              <button type="button" className="k-button-secondary min-h-11" disabled={!points.length || busy || Boolean(attemptId.current)}
                onClick={() => {
                  setPoints((previous) => previous.filter(({ t }) => t !== markOrder.at(-1)))
                  setMarkOrder((previous) => previous.slice(0, -1))
                }}>Deshacer punto</button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-sm text-white/75">
                Medida real (cm)
                <input className="k-input max-w-40" type="number" inputMode="decimal" min="1" max="500" step="0.1"
                  value={knownCm} disabled={busy || Boolean(attemptId.current)} onChange={(event) => setKnownCm(event.target.value)} />
              </label>
              <button type="button" className="k-button-secondary min-h-11" disabled={!reference.length || busy || Boolean(attemptId.current)}
                onClick={() => setReference([])}>Borrar referencia</button>
              <p className="w-full text-sm text-amber-200" aria-live="polite">{reference.length} de 2 extremos marcados.</p>
            </div>
          )}
          <LiftMetrics analysis={analysis} />
        </>
      ) : null}
      <button type="submit" className="k-button min-h-12" disabled={!canSave || busy}>{busy ? 'Guardando video…' : 'Guardar intento privado'}</button>
    </form>
  )
}
