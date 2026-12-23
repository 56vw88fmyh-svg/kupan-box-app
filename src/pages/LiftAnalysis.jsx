import { useClipUrl } from '../hooks/useClipUrl.js'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Tabs } from '../components/ui/Tabs.jsx'
import { LiftPoseReport } from '../components/lifts/LiftPoseReport.jsx'
import { LiftEditor } from '../components/lifts/LiftEditor.jsx'
import { LiftComparison } from '../components/lifts/LiftComparison.jsx'
import { LiftMetrics, LiftPlayback, LiftVideo } from '../components/lifts/LiftVideo.jsx'
import { formatCalendarDate } from '../utils/displayFormats.js'
import { getChileDateKey } from '../utils/chileDateTime.js'
import { formatLiftNumber, liftMetricLabels, liftMovements, liftProgress, sameLiftSeries } from '../utils/liftAnalysis.js'
import {
  deleteLiftAttempt, downloadLiftClip, finishLiftAttempt, liftError, listLiftAttempts,
  postLiftFeedback, saveLiftAttempt, setLiftSharing,
} from '../services/liftAnalysisService.js'

const savedAttemptNotice = 'Intento guardado en tu historial privado.'

function attemptTitle(attempt) {
  return `${liftMovements[attempt.movement]} · ${formatLiftNumber(attempt.load_kg)} kg`
}

function attemptDate(attempt) {
  return formatCalendarDate(getChileDateKey(new Date(attempt.created_at)))
}

function useLiftClips(attempts) {
  const [loaded, setLoaded] = useState({ clips: [], error: '' })
  const [first, second] = attempts
  const leftId = first?.id
  const leftOwner = first?.profile_id
  const rightId = second?.id
  const rightOwner = second?.profile_id
  useEffect(() => {
    let ignore = false
    const requested = [
      { id: leftId, profile_id: leftOwner },
      { id: rightId, profile_id: rightOwner },
    ].filter(({ id }) => id)
    if (!requested.length) return undefined
    Promise.all(requested.map(downloadLiftClip)).then(
      (clips) => { if (!ignore) setLoaded({ clips, error: '' }) },
      (error) => { if (!ignore) setLoaded({ clips: [], error: liftError(error) }) },
    )
    return () => { ignore = true }
  }, [leftId, leftOwner, rightId, rightOwner])
  return loaded
}

function AttemptDetail({ attempt, forReview, busy, onAction, close }) {
  const videoRef = useRef(null)
  const { clips, error } = useLiftClips([attempt])
  const src = useClipUrl(clips[0])
  const [duration, setDuration] = useState(attempt.analysis.duration)
  const [videoError, setVideoError] = useState('')
  const [feedback, setFeedback] = useState(attempt.coach_feedback ?? '')
  const [confirm, setConfirm] = useState('')

  return (
    <section className="k-card space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-white">{attemptTitle(attempt)}</h2>
          <p className="text-sm text-white/75">{forReview ? `${attempt.athlete_name} · ` : ''}{attemptDate(attempt)}</p>
        </div>
        <button type="button" className="k-button-secondary min-h-11" disabled={busy} onClick={close}>Volver al historial</button>
      </div>
      {src ? (
        <>
          <LiftVideo src={src} videoRef={videoRef} analysis={attempt.analysis} onMetadata={(info) => setDuration(info.duration || attempt.analysis.duration)}
            onError={() => setVideoError('Este navegador no pudo reproducir el video.')} />
          <LiftPlayback videoRef={videoRef} duration={duration} />
        </>
      ) : !error ? <p role="status" className="text-sm text-white/75">Cargando video…</p> : null}
      {error || videoError ? <p role="alert" className="text-sm text-amber-200">{error || videoError}</p> : null}
      <LiftPoseReport analysis={attempt.analysis} movement={attempt.movement} videoRef={videoRef} />
      {attempt.analysis.points?.length ? <LiftMetrics analysis={attempt.analysis} /> : null}
      {forReview ? (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault()
          onAction(() => postLiftFeedback(attempt.id, feedback.trim()), 'Comentario guardado.')
        }}>
          <label className="grid gap-1 text-sm text-white/75">
            Comentario para el alumno
            <textarea className="k-input min-h-24" required maxLength={1000} value={feedback} onChange={(event) => setFeedback(event.target.value)} />
          </label>
          <button type="submit" className="k-button min-h-11" disabled={busy || !feedback.trim()}>Guardar comentario</button>
        </form>
      ) : (
        <>
          <section className="rounded-lg border border-white/15 p-3">
            <h3 className="font-bold text-white">Comentario del coach</h3>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-white/75">{attempt.coach_feedback || 'Todavía no hay un comentario.'}</p>
          </section>
          <p className="text-sm text-white/75">{attempt.shared_with_coach ? 'Compartido con el equipo de coaches.' : 'Video privado.'}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="k-button-secondary min-h-11" disabled={busy}
              onClick={() => attempt.shared_with_coach
                ? onAction(() => setLiftSharing(attempt.id, false), 'El video volvió a ser privado.')
                : setConfirm('share')}>
              {attempt.shared_with_coach ? 'Dejar de compartir' : 'Compartir con coach'}
            </button>
            <button type="button" className="k-button-secondary min-h-11" disabled={busy} onClick={() => setConfirm('delete')}>Eliminar intento</button>
          </div>
          {confirm ? (
            <div className="space-y-2 rounded-lg border border-white/15 p-3">
              <p className="text-sm text-white">{confirm === 'share'
                ? 'Los coaches y administradores de KUPAN podrán ver el video, su análisis y comentar el intento.'
                : 'Se eliminarán el video, el análisis y su comentario.'}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="k-button min-h-11" disabled={busy} onClick={async () => {
                  const deleting = confirm === 'delete'
                  const ok = await onAction(
                    () => deleting ? deleteLiftAttempt(attempt) : setLiftSharing(attempt.id, true),
                    deleting ? 'Intento eliminado.' : 'Intento compartido.',
                  )
                  if (ok) { setConfirm(''); if (deleting) close() }
                }}>{confirm === 'share' ? 'Confirmar y compartir' : 'Eliminar video'}</button>
                <button type="button" className="k-button-secondary min-h-11" disabled={busy} onClick={() => setConfirm('')}>Cancelar</button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

function Comparison({ attempts }) {
  const { clips, error } = useLiftClips(attempts)
  if (error) return <p role="alert" className="k-card p-4 text-sm text-amber-200">{error}</p>
  return <LiftComparison attempts={attempts} clips={clips} />
}

function LiftProgress({ attempts }) {
  const [selected, setSelected] = useState('')
  const [metric, setMetric] = useState('duration')
  const series = [...new Map(attempts.map((item) => [`${item.movement}/${item.load_kg}`, item])).entries()]
  const choice = series.find(([key]) => key === selected) ?? series[0]
  if (!choice) return <p className="k-card p-4 text-sm text-white/75">Guarda un levantamiento para revisar tu progreso.</p>
  const entries = liftProgress(attempts, choice[1], metric)
  const [, unit] = liftMetricLabels[metric]
  const max = Math.max(0, ...entries.map(({ value }) => value))

  return (
    <section className="k-card space-y-4 p-4 sm:p-6">
      <h2 className="text-xl font-black text-white">Progreso por variante y carga</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm text-white/75">
          Variante y carga
          <select className="k-input" value={choice[0]} onChange={(event) => setSelected(event.target.value)}>
            {series.map(([key, attempt]) => <option key={key} value={key}>{attemptTitle(attempt)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm text-white/75">
          Métrica
          <select className="k-input" value={metric} onChange={(event) => setMetric(event.target.value)}>
            {Object.entries(liftMetricLabels).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      {entries.length < 2 ? (
        <p className="text-sm text-white/75">{entries.length ? 'Todavía hay un solo dato para esta serie.' : 'Aún no hay mediciones para esta serie.'}</p>
      ) : null}
      <ol className="space-y-3">
        {entries.map(({ attempt, value }, index) => (
          <li className="space-y-1" key={attempt.id}>
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="text-white/75">Intento {index + 1} · {attemptDate(attempt)}</span>
              <strong className="text-white">{formatLiftNumber(value)} {unit}</strong>
            </div>
            <div className="h-2 overflow-hidden rounded bg-white/10" aria-hidden="true">
              <div className="h-full rounded bg-lime-300" style={{ width: `${max ? value / max * 100 : 0}%` }} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

export default function LiftAnalysis({ currentUser }) {
  const location = useLocation()
  const staff = ['admin','coach'].includes(currentUser.role)
  const [tab, setTab] = useState(staff && location.search === '?review=1' ? 'review' : 'history')
  const [attempts, setAttempts] = useState([])
  const [selection, setSelection] = useState([])
  const [openId, setOpenId] = useState('')
  const [comparing, setComparing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const noticeRef = useRef(null)
  const forReview = tab === 'review'
  const ready = attempts.filter((attempt) => attempt.state === 'ready')
  const reading = ready.find((attempt) => attempt.id === openId)
  const compared = selection.map((id) => ready.find((attempt) => attempt.id === id)).filter(Boolean)

  useEffect(() => {
    let cancelled = false
    listLiftAttempts(currentUser.id, forReview).then(
      (items) => { if (!cancelled) { setAttempts(items); setLoading(false) } },
      (error) => { if (!cancelled) { setAttempts([]); setError(liftError(error)); setLoading(false) } },
    )
    return () => { cancelled = true }
  }, [currentUser.id, forReview, refresh])

  function changeTab(next) {
    if (next === tab) return
    if ((next === 'review') !== forReview) {
      setAttempts([])
      setLoading(true)
    }
    setTab(next)
    setOpenId('')
    setSelection([])
    setComparing(false)
    setNotice('')
    setError('')
  }

  useEffect(() => {
    if (notice === savedAttemptNotice && tab === 'history') noticeRef.current?.focus()
  }, [notice, tab])

  async function act(operation, success) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await operation()
      setRefresh((value) => value + 1)
      setNotice(success)
      return true
    } catch (error) {
      setRefresh((value) => value + 1)
      setError(liftError(error))
      return false
    } finally {
      setBusy(false)
    }
  }

  function toggle(attempt) {
    if (selection.includes(attempt.id)) setSelection((previous) => previous.filter((id) => id !== attempt.id))
    else if (selection.length < 2) setSelection((previous) => [...previous, attempt.id])
  }

  return (
    <div className="k-lifts space-y-4">
      <Tabs label="Análisis de levantamientos" items={[
        { id: 'history', label: 'Historial' },
        { id: 'new', label: 'Nuevo intento' },
        { id: 'progress', label: 'Progreso' },
        ...(staff ? [{ id: 'review', label: 'Para revisar' }] : []),
      ]} value={tab} onChange={(next) => { if (!busy) changeTab(next) }} panelId="lift-analysis-panel" />
      <div id="lift-analysis-panel" role="tabpanel" aria-label="Análisis de levantamientos" className="space-y-4">
        {error && tab !== 'new' ? (
          <div className="k-card p-4 text-sm text-amber-200" role="alert">
            {error}
            <button type="button" className="ml-3 underline" onClick={() => {
              setError(''); setLoading(true); setRefresh((value) => value + 1)
            }}>Actualizar historial</button>
          </div>
        ) : null}
        {notice ? <p ref={noticeRef} tabIndex={-1} role="status" className="k-card p-4 text-sm text-lime-200">{notice}</p> : null}
        {tab === 'new' ? <LiftEditor busy={busy} saveError={error} onSave={async (attempt, file) => {
          if (await act(() => saveLiftAttempt({ ...attempt, profile_id: currentUser.id }, file), savedAttemptNotice)) {
            setTab('history')
            setOpenId(attempt.id)
          }
        }} /> : null}
        {loading && tab !== 'new' ? <p role="status" className="k-card p-4 text-sm text-white/75">Cargando levantamientos…</p> : null}
        {!loading && tab === 'progress' ? <LiftProgress attempts={ready} /> : null}
        {!loading && (tab === 'history' || forReview) && (
          reading ? <AttemptDetail key={reading.id} attempt={reading} forReview={forReview} busy={busy} onAction={act} close={() => setOpenId('')} />
            : comparing && compared.length === 2 ? (
              <>
                <button type="button" className="k-button-secondary min-h-11" onClick={() => setComparing(false)}>Volver al historial</button>
                <Comparison key={selection.join('/')} attempts={compared} />
              </>
            ) : (
              <section className="k-card space-y-4 p-4 sm:p-6">
                <h2 className="text-xl font-black text-white">{forReview ? 'Videos compartidos con el equipo' : 'Historial de levantamientos'}</h2>
                {!attempts.length && !error ? <p className="text-sm text-white/75">{forReview ? 'Todavía no hay videos compartidos.' : 'Graba o sube tu primer intento para empezar.'}</p> : null}
                {!forReview && ready.length >= 2 ? (
                  <div className="space-y-2">
                    <p className="text-sm text-white/75">Marca dos intentos de la misma variante y carga para compararlos.</p>
                    <button type="button" className="k-button-secondary min-h-11" disabled={compared.length !== 2} onClick={() => setComparing(true)}>
                      Comparar ({compared.length}/2)
                    </button>
                  </div>
                ) : null}
                <ul className="space-y-2">
                  {attempts.map((attempt) => (
                    <li className="rounded-lg border border-white/15 p-3" key={attempt.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-bold text-white">{attemptTitle(attempt)}</h3>
                          <p className="text-sm text-white/75">{forReview ? `${attempt.athlete_name} · ` : ''}{attemptDate(attempt)}</p>
                        </div>
                        {attempt.state === 'ready' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {!forReview && ready.length >= 2 ? (
                              <label className="flex min-h-11 items-center gap-2 text-sm text-white">
                                <input type="checkbox" className="h-5 w-5 accent-lime-300" checked={selection.includes(attempt.id)}
                                  aria-label={`Comparar ${attemptTitle(attempt)} del ${attemptDate(attempt)}`}
                                  disabled={!selection.includes(attempt.id) && (selection.length >= 2 || (compared.length > 0 && !sameLiftSeries(compared[0], attempt)))}
                                  onChange={() => toggle(attempt)} />
                                Comparar
                              </label>
                            ) : null}
                            <button type="button" className="k-button-secondary min-h-11" onClick={() => setOpenId(attempt.id)}>Ver análisis</button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {attempt.state === 'draft' ? (
                              <button type="button" className="k-button-secondary min-h-11" disabled={busy}
                                onClick={() => act(() => finishLiftAttempt(attempt.id), 'Intento guardado.')}>Verificar carga</button>
                            ) : null}
                            <button type="button" className="k-button-secondary min-h-11" disabled={busy}
                              onClick={() => act(() => deleteLiftAttempt(attempt), 'Carga eliminada.')}>
                              {attempt.state === 'draft' ? 'Descartar carga pendiente' : 'Completar eliminación'}
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )
        )}
      </div>
    </div>
  )
}
