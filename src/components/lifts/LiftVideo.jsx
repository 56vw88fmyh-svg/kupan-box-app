import { useEffect, useMemo, useRef, useState } from 'react'
import { decodeLiftPose, poseAtTime, poseConnections, poseLandmarkIds } from '../../utils/liftPose.js'
import { liftVideoDuration } from '../../services/liftVideoMedia.js'
import { formatLiftNumber, liftMetrics, liftMetricLabels } from '../../utils/liftAnalysis.js'

const speeds = [0.25, 0.5, 1]

export function LiftVideo({ src, videoRef, analysis, onMetadata, onError, onMark, markerMode, durationFallback, disabled = false }) {
  const canvasRef = useRef(null)
  const [metadata, setMetadata] = useState(null)
  const [cursor, setCursor] = useState(null)
  const [showPose, setShowPose] = useState(true)
  const poseFrames = useMemo(() => decodeLiftPose(analysis.pose), [analysis.pose])
  const barPoints = analysis.points
  const calibrationPoints = analysis.calibration?.points
  const size = metadata ?? analysis
  const width = size?.width || 16
  const height = size?.height || 9

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas.getContext('2d')
    if (!context) return undefined
    const video = videoRef.current
    let frameHandle
    const line = (from, to) => {
      context.moveTo(from.x * canvas.width, from.y * canvas.height)
      context.lineTo(to.x * canvas.width, to.y * canvas.height)
    }
    const dots = (points, radius) => {
      for (const { x, y } of points) {
        context.beginPath()
        context.arc(x * canvas.width, y * canvas.height, radius, 0, Math.PI * 2)
        context.fill()
      }
    }
    const drawPath = (points, color) => {
      if (!points?.length) return
      context.strokeStyle = color
      context.fillStyle = color
      context.lineWidth = 2.5
      context.beginPath()
      for (let i = 1; i < points.length; i++) line(points[i - 1], points[i])
      context.stroke()
      dots(points, 3.5)
    }

    const paint = (time = video?.currentTime ?? 0) => {
      context.clearRect(0, 0, canvas.width, canvas.height)
      drawPath(barPoints, '#bef264')
      drawPath(calibrationPoints, '#fbbf24')
      const pose = showPose ? poseAtTime(poseFrames, time) : null
      if (pose) {
        context.lineWidth = 3
        context.lineCap = 'round'
        const colors = { center: '#ffffff', left: '#67e8f9', right: '#f9a8d4' }
        for (const [side, connections] of Object.entries(poseConnections)) {
          context.strokeStyle = colors[side]
          context.beginPath()
          for (const [a, b] of connections) {
            if (pose[a] && pose[b]) line(pose[a], pose[b])
          }
          context.stroke()
        }
        context.fillStyle = '#ffffff'
        dots(poseLandmarkIds.flatMap((id) => pose[id] ? [pose[id]] : []), 3)
      }
      if (cursor && markerMode) {
        const x = cursor.x * canvas.width
        const y = cursor.y * canvas.height
        context.strokeStyle = '#fff'
        context.lineWidth = 2
        context.beginPath()
        context.moveTo(x - 8, y)
        context.lineTo(x + 8, y)
        context.moveTo(x, y - 8)
        context.lineTo(x, y + 8)
        context.stroke()
      }
    }

    paint()
    if (!showPose || !poseFrames || !video) return undefined
    const hasVideoCallback = typeof video.requestVideoFrameCallback === 'function'
    const onSeek = () => paint()
    const schedule = () => {
      if (hasVideoCallback) frameHandle = video.requestVideoFrameCallback((_, frame) => { paint(frame.mediaTime); schedule() })
      else if (!video.paused) frameHandle = window.requestAnimationFrame(() => { paint(); schedule() })
    }
    const start = () => {
      if (frameHandle == null || !hasVideoCallback) schedule()
    }
    const events = ['seeked', 'loadeddata', 'timeupdate', 'pause']
    events.forEach((event) => video.addEventListener(event, onSeek))
    video.addEventListener('play', start)
    start()
    return () => {
      if (frameHandle != null) {
        if (hasVideoCallback) video.cancelVideoFrameCallback(frameHandle)
        else window.cancelAnimationFrame(frameHandle)
      }
      events.forEach((event) => video.removeEventListener(event, onSeek))
      video.removeEventListener('play', start)
    }
  }, [barPoints, calibrationPoints, cursor, markerMode, width, height, videoRef, src, showPose, poseFrames])

  function mark(point) {
    const video = videoRef.current
    if (disabled || !video || video.readyState < 2 || video.seeking) return
    video.pause()
    onMark({ ...point, t: video.currentTime })
  }

  return (
    <div className="min-w-0 space-y-2">
    <div
      className="relative mx-auto overflow-hidden rounded-xl bg-black"
      style={{ width: `min(100%, ${(width / height) * 53}vh)`, aspectRatio: `${width} / ${height}` }}
    >
      <video
        className="absolute inset-0 h-full w-full"
        ref={videoRef}
        src={src}
        preload="auto"
        playsInline
        muted
        aria-label="Video del levantamiento"
        onError={onError}
        onDurationChange={({ currentTarget: video }) => {
          if (video.readyState < 1 || !Number.isFinite(video.duration) || video.duration <= 0) return
          onMetadata?.({ width: video.videoWidth, height: video.videoHeight, duration: video.duration })
        }}
        onLoadedMetadata={({ currentTarget: video }) => {
          const info = { width: video.videoWidth, height: video.videoHeight, duration: liftVideoDuration(video, durationFallback ?? analysis.duration) }
          setMetadata(info)
          onMetadata?.(info)
        }}
      />
      <canvas
        ref={canvasRef}
        width={Math.round(540 * Math.min(1, width / height))}
        height={Math.round(540 * Math.min(1, height / width))}
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      />
      {markerMode ? (
        <button
          type="button"
          disabled={disabled}
          className="absolute inset-0 h-full w-full cursor-crosshair focus-visible:outline focus-visible:-outline-offset-4 focus-visible:outline-white"
          aria-label="Marcar punto. Usa las flechas para mover el cursor y Enter para confirmar."
          onBlur={() => setCursor(null)}
          onKeyDown={(event) => {
            const direction = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] }[event.key]
            if (!direction) return
            event.preventDefault()
            const current = cursor ?? { x: 0.5, y: 0.5 }
            const step = event.shiftKey ? 0.03 : 0.006
            setCursor({
              x: Math.max(0, Math.min(1, current.x + direction[0] * step)),
              y: Math.max(0, Math.min(1, current.y + direction[1] * step)),
            })
          }}
          onClick={(event) => {
            if (!event.detail) {
              mark(cursor ?? { x: 0.5, y: 0.5 })
              return
            }
            const bounds = event.currentTarget.getBoundingClientRect()
            mark({ x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height })
          }}
        />
      ) : null}
    </div>
    {poseFrames ? (
      <label className="flex min-h-9 items-center gap-2 text-sm text-white/80">
        <input type="checkbox" checked={showPose} className="h-5 w-5 accent-lime-300" onChange={(event) => setShowPose(event.target.checked)} />
        Mostrar esqueleto
      </label>
    ) : null}
    </div>
  )
}

export function LiftPlayback({ videoRef, duration, disabled = false }) {
  const [playback, setPlayback] = useState({ playing: false, time: 0 })
  const [speed, setSpeed] = useState(1)
  const [playError, setPlayError] = useState('')
  useEffect(() => {
    const video = videoRef.current
    if (!video) return undefined
    const update = () => setPlayback({ playing: !video.paused, time: video.currentTime })
    const events = ['timeupdate', 'seeked', 'play', 'pause', 'ended', 'loadedmetadata']
    events.forEach((event) => video.addEventListener(event, update))
    update()
    return () => events.forEach((event) => video.removeEventListener(event, update))
  }, [videoRef])

  function seek(time) {
    videoRef.current.pause()
    videoRef.current.currentTime = Math.max(0, Math.min(duration, time))
  }

  return (
    <div className="space-y-2">
      <label className="block text-sm text-white/75">
        Video · {formatLiftNumber(playback.time)} s
        <input className="block w-full accent-lime-300" type="range" min="0" max={duration} step="0.01"
          disabled={disabled || !duration} value={playback.time} onChange={(event) => seek(Number(event.target.value))} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="k-button-secondary min-h-11" disabled={disabled || !duration}
          onClick={() => {
            setPlayError('')
            if (playback.playing) videoRef.current.pause()
            else videoRef.current.play().catch(() => setPlayError('No se pudo reproducir el video. Inténtalo de nuevo o vuelve a abrirlo.'))
          }}>
          {playback.playing ? 'Pausar' : 'Reproducir'}
        </button>
        <button type="button" className="k-button-secondary min-h-11" disabled={disabled || !duration}
          onClick={() => seek(videoRef.current.currentTime - 0.05)}>−0,05 s</button>
        <button type="button" className="k-button-secondary min-h-11" disabled={disabled || !duration}
          onClick={() => seek(videoRef.current.currentTime + 0.05)}>+0,05 s</button>
        <label className="flex items-center gap-2 text-sm text-white/75">
          Velocidad
          <select className="k-input min-h-11" value={speed} disabled={disabled || !duration} onChange={(event) => {
            const rate = Number(event.target.value)
            videoRef.current.playbackRate = rate
            setSpeed(rate)
          }}>
            {speeds.map((rate) => <option key={rate} value={rate}>{formatLiftNumber(rate)}×</option>)}
          </select>
        </label>
      </div>
      {playError ? <p role="alert" className="text-sm text-amber-200">{playError}</p> : null}
    </div>
  )
}

export function LiftMetrics({ analysis }) {
  const metrics = liftMetrics(analysis)
  return (
    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {Object.entries(liftMetricLabels).map(([key, [label, unit]]) => (
        <div className="rounded-lg border border-white/15 bg-black/25 p-3" key={key}>
          <dt className="text-xs font-semibold text-white/75">{label}</dt>
          <dd className="mt-1 text-lg font-black text-white">
            {metrics?.[key] == null ? (key === 'duration' ? 'Por marcar' : 'Por calibrar') : `${formatLiftNumber(metrics[key])} ${unit}`}
          </dd>
        </div>
      ))}
    </dl>
  )
}
