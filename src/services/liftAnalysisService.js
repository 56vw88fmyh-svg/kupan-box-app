import { supabase } from '../lib/supabase.js'
import { videoMime } from '../utils/liftAnalysis.js'

const bucket = 'kupan-lift-clips'
const clipPath = (attempt) => [attempt.profile_id, attempt.id, 'clip'].join('/')

function readResult({ data, error }) {
  if (error) throw error
  return data
}

export async function listLiftAttempts(userId, forReview = false) {
  if (!supabase) throw new Error('LIFT_ACCESS_REQUIRED')
  let query = supabase.from('lift_attempts').select('*').order('created_at', { ascending: false })
  query = forReview ? query.eq('shared_with_coach', true).eq('state', 'ready') : query.eq('profile_id', userId)
  return readResult(await query)
}

export async function saveLiftAttempt(attempt, file) {
  const args = { attempt_id: attempt.id }
  const storage = supabase.storage.from(bucket)
  readResult(await supabase.rpc('reserve_lift_attempt', {
    ...args,
    exercise: attempt.movement,
    weight_kg: attempt.load_kg,
    measurement: attempt.analysis,
  }))
  const upload = await storage.upload(clipPath(attempt), file, { contentType: videoMime(file), cacheControl: '0' })
  // A previous retry might have reached Storage even if its response was lost.
  const finish = await supabase.rpc('publish_lift_attempt', args)
  if (finish.error) readResult(upload.error ? upload : finish)
}

export async function finishLiftAttempt(id) {
  readResult(await supabase.rpc('publish_lift_attempt', { attempt_id: id }))
}

export async function downloadLiftClip(attempt) {
  return readResult(await supabase.storage.from(bucket).download(clipPath(attempt), {}, { cache: 'no-store' }))
}

export async function setLiftSharing(id, share) {
  readResult(await supabase.rpc('share_lift_attempt', { attempt_id: id, share }))
}

export async function postLiftFeedback(id, feedback) {
  readResult(await supabase.rpc('review_lift_attempt', { attempt_id: id, feedback }))
}

export async function deleteLiftAttempt(attempt) {
  const args = { attempt_id: attempt.id }
  readResult(await supabase.rpc('delete_lift_attempt', { ...args, finished: false }))
  readResult(await supabase.storage.from(bucket).remove([clipPath(attempt)]))
  readResult(await supabase.rpc('delete_lift_attempt', { ...args, finished: true }))
}

export function liftError(error) {
  const message = error?.message ?? ''
  if (message.includes('LIFT_PERSONAL_LIMIT')) return 'Llegaste a 10 videos. Puedes eliminar un intento para guardar otro.'
  if (message.includes('LIFT_STORAGE_LIMIT')) return 'Se llenó el espacio de videos de KUPAN.'
  if (message.includes('LIFT_UPLOAD_INCOMPLETE')) return 'El video todavía no se cargó por completo.'
  if (message.includes('LIFT_INVALID_ANALYSIS')) return 'Revisa la duración del video y vuelve a marcar el intento.'
  if (message.includes('LIFT_ACCESS_REQUIRED')) return 'Tu cuenta no tiene acceso a este intento.'
  if (error?.code === 'PGRST205' || error?.code === '42P01') return 'El historial de levantamientos todavía no está disponible.'
  return 'No pudimos completar la operación. Revisa tu conexión e inténtalo de nuevo.'
}
