import { useEffect, useRef, useState } from 'react'
import { createLiftMediaRecording, liftRecordingSeconds } from '../../services/liftVideoMedia.js'

function cameraError(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return 'No se habilitó la cámara. Revisa el permiso del navegador o usa la cámara del teléfono y sube el clip.'
  }
  if (error?.name === 'NotFoundError' || error?.name === 'NotReadableError') {
    return 'La cámara no está disponible. Cierra otras apps que la estén usando o sube un video.'
  }
  if (error instanceof Error && error.message.startsWith('Este navegador')) return error.message
  return 'No pudimos usar la cámara. Abre la cámara del teléfono o sube un video.'
}

export function LiftRecorder({ onClip, disabled }) {
  const live = useRef(null)
  const active = useRef(null)
  const [stage, setStage] = useState('closed')
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => () => {
    const session = active.current
    active.current = null
    if (session) {
      window.clearInterval(session.timer)
      session.recording?.stop()
      session.stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  function endSession(session) {
    if (active.current !== session) return
    active.current = null
    window.clearInterval(session.timer)
    session.recording?.stop()
    session.stream?.getTracks().forEach((track) => track.stop())
    setStage('closed')
  }

  async function openCamera() {
    setError('')
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError('Este navegador no permite grabar dentro de la app. Usa «Cámara del teléfono» o «Subir video».')
      return
    }
    const session = {}
    active.current = session
    setStage('opening')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 720 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
      })
      if (active.current !== session) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      session.stream = stream
      live.current.srcObject = stream
      await live.current.play()
      if (active.current === session) setStage('preview')
    } catch (problem) {
      if (active.current === session) {
        endSession(session)
        setError(cameraError(problem))
      }
    }
  }

  function stopRecording(session) {
    if (!session.recording) return
    window.clearInterval(session.timer)
    session.duration = (window.performance.now() - session.started) / 1000
    setStage('finishing')
    session.recording.stop()
  }

  async function startRecording() {
    const session = active.current
    if (!session?.stream || session.recording) return
    try {
      session.recording = createLiftMediaRecording(session.stream)
      session.started = window.performance.now()
      setSeconds(0)
      setStage('recording')
      session.timer = window.setInterval(() => {
        const elapsed = (window.performance.now() - session.started) / 1000
        setSeconds(Math.min(liftRecordingSeconds, Math.floor(elapsed)))
        if (elapsed >= liftRecordingSeconds) stopRecording(session)
      }, 150)
      const file = await session.recording.result
      if (active.current !== session) return
      endSession(session)
      onClip(file, Math.min(session.duration ?? 0, liftRecordingSeconds + 1), true)
    } catch (problem) {
      if (active.current === session) {
        endSession(session)
        setError(problem instanceof Error ? problem.message : 'No pudimos terminar la grabación. Inténtalo de nuevo.')
      }
    }
  }

  return (
    <div className="space-y-2">
      {stage === 'closed' ? (
        <button type="button" className="k-button min-h-11" disabled={disabled} onClick={openCamera}>Grabar video</button>
      ) : (
        <div className="space-y-3 rounded-xl border border-white/15 bg-black/25 p-3">
          <video ref={live} autoPlay muted playsInline aria-label="Vista previa de la cámara" className="mx-auto max-h-64 max-w-full rounded-lg" />
          <p className="text-sm text-white/80" role={stage === 'recording' ? 'timer' : 'status'}>
            {stage === 'opening' ? 'Abriendo la cámara y esperando el permiso…'
              : stage === 'preview' ? 'Cámara lista. Asegúrate de que se vea el cuerpo completo.'
                : stage === 'recording' ? `Grabando · ${seconds} / ${liftRecordingSeconds} s` : 'Preparando la grabación…'}
          </p>
          <div className="flex flex-wrap gap-2">
            {stage === 'preview' ? <button type="button" className="k-button min-h-11" onClick={startRecording}>Iniciar grabación</button> : null}
            {stage === 'recording' ? <button type="button" className="k-button min-h-11" onClick={() => stopRecording(active.current)}>Detener y usar video</button> : null}
            {stage !== 'finishing' ? <button type="button" className="k-button-secondary min-h-11" onClick={() => endSession(active.current)}>Cerrar cámara</button> : null}
          </div>
        </div>
      )}
      {error ? <p role="alert" className="text-sm text-amber-200">{error}</p> : null}
    </div>
  )
}
