import { maxLiftClipBytes } from '../utils/liftAnalysis.js'

export const maxLiftClipSeconds = 30
export const liftRecordingSeconds = 20

export function waitForMedia(target, event, { signal, timeout = 12000, start } = {}) {
  return new Promise((resolve, reject) => {
    const complete = (error) => {
      window.clearTimeout(timer)
      target.removeEventListener(event, success)
      target.removeEventListener('error', failed)
      signal?.removeEventListener('abort', aborted)
      if (error) reject(error)
      else resolve()
    }
    const success = () => complete()
    const failed = () => complete(new Error('El navegador no pudo abrir este video. Prueba con un MP4.'))
    const aborted = () => complete(signal.reason)
    const timer = window.setTimeout(() => complete(new Error('El video tardó demasiado en responder. Prueba con otro clip.')), timeout)
    target.addEventListener(event, success, { once: true })
    target.addEventListener('error', failed, { once: true })
    signal?.addEventListener('abort', aborted, { once: true })
    if (signal?.aborted) aborted()
    else {
      try { start?.() } catch (error) { complete(error) }
    }
  })
}

export async function openLiftVideo(file, signal) {
  const url = window.URL.createObjectURL(file)
  const video = document.createElement('video')
  video.preload = 'auto'
  video.muted = true
  video.playsInline = true
  video.setAttribute('aria-hidden', 'true')
  video.style.cssText = 'position:fixed;left:-4px;top:0;width:1px;height:1px;pointer-events:none'
  document.body.appendChild(video)
  const close = () => {
    video.pause()
    video.removeAttribute('src')
    video.load()
    video.remove()
    window.URL.revokeObjectURL(url)
  }
  try {
    await waitForMedia(video, 'loadedmetadata', { signal, start: () => { video.src = url } })
    if (video.readyState < 2) await waitForMedia(video, 'loadeddata', { signal })
    return { video, close }
  } catch (error) {
    close()
    throw error
  }
}

export function liftVideoDuration(video, fallback) {
  return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : fallback
}

export async function seekLiftFrame(video, time, signal) {
  if (!video.seeking && Math.abs(video.currentTime - time) < 0.001 && video.readyState >= 2) return
  await waitForMedia(video, 'seeked', { signal, timeout: 4500, start: () => { video.currentTime = time } })
}

export function createLiftMediaRecording(stream) {
  const { MediaRecorder } = window
  if (!MediaRecorder) throw new Error('Este navegador no permite grabación directa. Usa la cámara del teléfono y luego sube el clip.')
  const mimeType = ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm']
    .find((type) => MediaRecorder.isTypeSupported?.(type))
  const options = { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 1_150_000 }
  const recorder = new MediaRecorder(stream, options)
  const chunks = []
  let settle
  let fail
  const result = new Promise((resolve, reject) => { settle = resolve; fail = reject })
  recorder.addEventListener('dataavailable', (event) => { if (event.data.size) chunks.push(event.data) })
  recorder.addEventListener('error', () => fail(new Error('La grabación se interrumpió. Inténtalo de nuevo o sube un video.')), { once: true })
  recorder.addEventListener('stop', () => {
    const type = (recorder.mimeType || chunks[0]?.type || 'video/mp4').split(';')[0]
    if (!chunks.length) {
      fail(new Error('La cámara no entregó un video. Graba un poco más de tiempo.'))
      return
    }
    if (!['video/mp4', 'video/webm'].includes(type)) {
      fail(new Error('La cámara entregó un formato incompatible. Usa la cámara del teléfono y sube el clip.'))
      return
    }
    const extension = type === 'video/mp4' ? 'mp4' : 'webm'
    settle(new window.File(chunks, `levantamiento.${extension}`, { type }))
  }, { once: true })
  recorder.start(400)
  return { result, stop: () => { if (recorder.state !== 'inactive') recorder.stop() } }
}

export async function compressLiftFile(file, signal, onProgress) {
  const { video, close } = await openLiftVideo(file, signal)
  const canvas = document.createElement('canvas')
  let stream
  let recording
  let animation
  try {
    const duration = liftVideoDuration(video)
    if (!duration || duration > maxLiftClipSeconds + 0.02) {
      throw new Error('El video debe durar hasta 30 segundos. Recórtalo a un solo intento y vuelve a seleccionarlo.')
    }
    const ratio = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.max(2, Math.floor(video.videoWidth * ratio / 2) * 2)
    canvas.height = Math.max(2, Math.floor(video.videoHeight * ratio / 2) * 2)
    if (!canvas.captureStream || !window.MediaRecorder) {
      throw new Error('Este navegador no puede optimizar este archivo. Carga un clip de hasta 6 MB o grábalo desde la app.')
    }
    const context = canvas.getContext('2d', { alpha: false })
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    stream = canvas.captureStream(24)
    const ended = waitForMedia(video, 'ended', { signal, timeout: 45000 })
    ended.catch(() => {})
    await Promise.race([video.play(), ended])
    recording = createLiftMediaRecording(stream)
    const paint = () => {
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      onProgress(Math.round(Math.min(1, video.currentTime / duration) * 100))
      if (!video.ended) animation = window.requestAnimationFrame(paint)
    }
    animation = window.requestAnimationFrame(paint)
    await Promise.race([ended, recording.result])
    recording.stop()
    const compressed = await recording.result
    if (compressed.size > maxLiftClipBytes) throw new Error('El clip todavía supera 6 MB. Recórtalo a un solo intento y vuelve a subirlo.')
    const savedDuration = Math.min(duration, video.currentTime)
    return { file: compressed, duration: savedDuration }
  } finally {
    if (animation) window.cancelAnimationFrame(animation)
    if (recording) {
      recording.stop()
      recording.result.catch(() => {})
    }
    stream?.getTracks().forEach((track) => track.stop())
    close()
  }
}
