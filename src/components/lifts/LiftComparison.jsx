import { useClipUrl } from '../../hooks/useClipUrl.js'
import { useEffect, useRef, useState } from 'react'
import { formatLiftNumber, liftMovements, liftPlaybackWindow } from '../../utils/liftAnalysis.js'
import { LiftMetrics, LiftVideo } from './LiftVideo.jsx'

export function LiftComparison({ attempts, clips }) {
  const leftRef = useRef(null)
  const rightRef = useRef(null)
  const leftUrl = useClipUrl(clips[0])
  const rightUrl = useClipUrl(clips[1])
  const [left, right] = attempts
  const [ready, setReady] = useState({})
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(0.5)
  const [error, setError] = useState('')
  const leftWindow = liftPlaybackWindow(left.analysis)
  const rightWindow = liftPlaybackWindow(right.analysis)
  const leftStart = leftWindow.start
  const rightStart = rightWindow.start
  const leftDuration = leftWindow.end - leftStart
  const rightDuration = rightWindow.end - rightStart
  const end = Math.max(leftDuration, rightDuration)
  const canPlay = Boolean(ready.left && ready.right && !error)

  function pause() {
    leftRef.current.pause()
    rightRef.current.pause()
    setPlaying(false)
  }

  function seek(time) {
    leftRef.current.currentTime = leftStart + Math.min(time, leftDuration)
    rightRef.current.currentTime = rightStart + Math.min(time, rightDuration)
    setPosition(time)
  }

  async function play() {
    if (position >= end - 0.01) seek(0)
    const time = position >= end - 0.01 ? 0 : position
    const videos = [[leftRef.current, leftDuration], [rightRef.current, rightDuration]]
    try {
      await Promise.all(videos.filter(([, duration]) => time < duration).map(([video]) => {
        video.playbackRate = rate
        return video.play()
      }))
      setPlaying(true)
    } catch {
      pause()
      setError('El navegador no pudo reproducir ambos videos al mismo tiempo.')
    }
  }

  useEffect(() => {
    if (!playing) return undefined
    const leftVideo = leftRef.current
    const rightVideo = rightRef.current
    const leader = leftDuration >= rightDuration ? leftVideo : rightVideo
    const follower = leader === leftVideo ? rightVideo : leftVideo
    const leaderStart = leader === leftVideo ? leftStart : rightStart
    const followerStart = leader === leftVideo ? rightStart : leftStart
    const followerDuration = leader === leftVideo ? rightDuration : leftDuration
    const tick = () => {
      const time = Math.max(0, Math.min(end, leader.currentTime - leaderStart))
      setPosition(time)
      const target = followerStart + Math.min(time, followerDuration)
      if (time >= followerDuration) follower.pause()
      if (!follower.seeking && Math.abs(follower.currentTime - target) > 0.10) follower.currentTime = target
      if (time >= end - 0.025 || leader.ended) {
        leader.pause()
        follower.pause()
        leader.currentTime = leaderStart + end
        follower.currentTime = followerStart + followerDuration
        setPosition(end)
        setPlaying(false)
      }
    }
    const interval = window.setInterval(tick, 40)
    return () => window.clearInterval(interval)
  }, [playing, leftStart, rightStart, leftDuration, rightDuration, end])

  return (
    <section className="k-card space-y-4 p-4 sm:p-6">
      <h2 className="text-xl font-black text-white">Comparar intentos</h2>
      <p className="text-sm text-white/75">Los videos se alinean con la primera marca de barra o el primer momento con seguimiento corporal. Cada uno se detiene al terminar ese tramo.</p>
      <div className="grid grid-cols-2 gap-2 sm:gap-4">
        {[[left,leftUrl,leftRef,'left',leftStart],[right,rightUrl,rightRef,'right',rightStart]].map(([attempt, url, ref, key, start], index) => (
          <div className="min-w-0 space-y-2" key={key}>
            <h3 className="text-sm font-bold text-white">{index === 0 ? 'A' : 'B'} · {liftMovements[attempt.movement]} · {formatLiftNumber(attempt.load_kg)} kg</h3>
            {url ? (
              <LiftVideo src={url} videoRef={ref} analysis={attempt.analysis}
                onMetadata={() => {
                  ref.current.currentTime = start
                  setReady((previous) => ({ ...previous, [key]: true }))
                }}
                onError={() => setError('No se pudo reproducir uno de los videos en este navegador.')} />
            ) : <p role="status" className="text-sm text-white/75">Cargando video…</p>}
            {attempt.analysis.points?.length ? <LiftMetrics analysis={attempt.analysis} /> : null}
          </div>
        ))}
      </div>
      <label className="block text-sm text-white/75">
        Tiempo desde el inicio · {formatLiftNumber(position)} s
        <input className="block w-full accent-lime-300" type="range" min="0" max={end} step="0.01" value={position}
          disabled={!canPlay} onChange={(event) => { pause(); seek(Number(event.target.value)) }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="k-button-secondary min-h-11" disabled={!canPlay} onClick={() => playing ? pause() : play()}>
          {playing ? 'Pausar ambos' : 'Reproducir ambos'}
        </button>
        <label className="flex items-center gap-2 text-sm text-white/75">
          Velocidad
          <select className="k-input min-h-11" disabled={!canPlay} value={rate} onChange={(event) => {
            const speed = Number(event.target.value)
            leftRef.current.playbackRate = speed
            rightRef.current.playbackRate = speed
            setRate(speed)
          }}>
            <option value="0.25">0,25×</option>
            <option value="0.5">0,5×</option>
            <option value="1">1×</option>
          </select>
        </label>
      </div>
      {error ? <p role="alert" className="text-sm text-amber-200">{error}</p> : null}
    </section>
  )
}
