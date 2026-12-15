import { useEffect, useRef, useState } from 'react'
import { formatLiftNumber, liftMetrics, liftMetricLabels } from '../../utils/liftAnalysis.js'

const speeds = [0.25, 0.5, 1]

export function LiftVideo({ src, videoRef, analysis, onMetadata, onError, onMark, markerMode, disabled = false }) {
  const canvasRef = useRef(null)
  const [metadata, setMetadata] = useState(null)
  const [cursor, setCursor] = useState(null)
  const size = metadata ?? analysis
  const width = size?.width || 16
  const height = size?.height || 9

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas.getContext('2d')
    context.clearRect(0, 0, canvas.width, canvas.height)
    const draw = (points, color) => {
      if (!points.length) return
      context.strokeStyle = color
      context.fillStyle = color
      context.lineWidth = 2.5
      context.beginPath()
      points.forEach(({ x, y }, index) => {
        const move = index === 0 ? 'moveTo' : 'lineTo'
        context[move](x * canvas.width, y * canvas.height)
      })
      context.stroke()
      for (const { x, y } of points) {
        context.beginPath()
        context.arc(x * canvas.width, y * canvas.height, 3.5, 0, Math.PI * 2)
        context.fill()
      }
    }
    draw(analysis.points ?? [], '#bef264')
    draw(analysis.calibration?.points ?? [], '#fbbf24')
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
  }, [analysis, cursor, markerMode, width, height])

  function mark(point) {
    const video = videoRef.current
    if (disabled || !video || video.readyState < 2 || video.seeking) return
    video.pause()
    onMark({ ...point, t: video.currentTime })
  }

  return (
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
        onLoadedMetadata={({ currentTarget: video }) => {
          const info = { width: video.videoWidth, height: video.videoHeight, duration: video.duration }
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
  )
}

export function LiftPlayback({ videoRef, duration, disabled = false }) {
  const [playback, setPlayback] = useState({ playing: false, time: 0 })
  const [speed, setSpeed] = useState(1)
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
          onClick={() => playback.playing ? videoRef.current.pause() : videoRef.current.play().catch(() => {})}>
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
