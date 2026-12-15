import { decodeLiftPose, poseWindow } from './liftPose.js'

export const liftMovements = {
  snatch: 'Snatch',
  'power-snatch': 'Power Snatch',
  'hang-snatch': 'Hang Snatch',
  'hang-power-snatch': 'Hang Power Snatch',
  clean: 'Clean',
  'power-clean': 'Power Clean',
  'hang-clean': 'Hang Clean',
  'hang-power-clean': 'Hang Power Clean',
  jerk: 'Jerk',
}

export const maxLiftClipBytes = 6_000_000
export const maxLiftPoints = 300
export const videoMimeTypes = ['video/mp4', 'video/quicktime', 'video/webm']

export function videoMime(file) {
  const type = file.type?.toLowerCase().split(';')[0]
  if (videoMimeTypes.includes(type)) return type
  const extension = file.name?.toLowerCase().split('.').at(-1)
  return { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }[extension]
}

export function addLiftPoint(points, point) {
  const t = Math.round(point.t * 1000) / 1000
  return [...points.filter((existing) => existing.t !== t), { ...point, t }].sort((a, b) => a.t - b.t)
}

function pixelDistance(a, b, width, height) {
  return Math.hypot((b.x - a.x) * width, (b.y - a.y) * height)
}

export function liftMetrics(analysis) {
  const { width, height, points = [], calibration } = analysis ?? {}
  if (points.length < 3 || !width || !height) return null
  const first = points[0]
  const duration = points.at(-1).t - first.t
  const ys = points.map(({ y }) => y)
  const xs = points.map(({ x }) => x)
  const risePixels = (first.y - Math.min(...ys)) * height
  const horizontalPixels = (Math.max(...xs) - Math.min(...xs)) * width
  const referencePixels = calibration?.points?.length === 2
    ? pixelDistance(...calibration.points, width, height)
    : 0
  const scale = referencePixels >= 10 && calibration.cm > 0 ? calibration.cm / referencePixels : null
  return {
    duration,
    rise: scale === null ? null : risePixels * scale,
    horizontal: scale === null ? null : horizontalPixels * scale,
  }
}

export function liftPlaybackWindow(analysis) {
  const points = analysis.points ?? []
  if (points.length >= 3) return { start: points[0].t, end: points.at(-1).t }
  return poseWindow(decodeLiftPose(analysis.pose)) ?? { start: 0, end: analysis.duration }
}

export const liftMetricLabels = {
  duration: ['Duración del tramo', 's'],
  rise: ['Ascenso máximo', 'cm'],
  horizontal: ['Recorrido horizontal', 'cm'],
}

export function sameLiftSeries(a, b) {
  return a.movement === b.movement && Number(a.load_kg) === Number(b.load_kg)
}

export function liftProgress(attempts, series, metric) {
  return attempts
    .filter((attempt) => attempt.state === 'ready' && sameLiftSeries(attempt, series))
    .map((attempt) => {
      const barMetrics = liftMetrics(attempt.analysis)
      const tracked = !barMetrics && metric === 'duration' ? poseWindow(decodeLiftPose(attempt.analysis.pose)) : null
      return { attempt, value: tracked ? tracked.end - tracked.start : barMetrics?.[metric] }
    })
    .filter(({ value }) => Number.isFinite(value))
    .sort((a, b) => a.attempt.created_at.localeCompare(b.attempt.created_at))
}

export const formatLiftNumber = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format
