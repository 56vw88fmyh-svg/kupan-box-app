export const poseFps = 10
export const poseMaxFrames = 300
export const poseLandmarkIds = [0, 7, 8, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]
export const poseConnections = {
  center: [[7, 0], [8, 0], [11, 12], [23, 24]],
  left: [[7, 11], [11, 13], [13, 15], [15, 19], [11, 23], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31]],
  right: [[8, 12], [12, 14], [14, 16], [16, 20], [12, 24], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]],
}

const missing = 255
const bytesPerFrame = poseLandmarkIds.length * 2
const trackedSide = {
  left: [7, 11, 13, 15, 19, 23, 25, 27, 31],
  right: [8, 12, 14, 16, 20, 24, 26, 28, 32],
}

export function compactLandmarks(landmarks = []) {
  return poseLandmarkIds.map((id) => {
    const p = landmarks[id]
    return p && p.visibility >= 0.55 && [p.x, p.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
      ? [Math.round(p.x * 254), Math.round(p.y * 254)]
      : [missing, missing]
  }).flat()
}

export function encodeLiftPose(frames) {
  if (frames.length < 3 || frames.length > poseMaxFrames) return null
  return { version: 1, fps: poseFps, samples: frames.length, data: globalThis.btoa(String.fromCharCode(...frames.flat())) }
}

export function decodeLiftPose(encoded) {
  const { version, fps, samples, data } = encoded ?? {}
  if (version !== 1 || fps !== poseFps || !Number.isInteger(samples) || samples < 3 || samples > poseMaxFrames
    || typeof data !== 'string' || data.length !== Math.ceil(samples * bytesPerFrame / 3) * 4) return null
  let bytes
  try {
    bytes = globalThis.atob(data)
  } catch {
    return null
  }
  if (bytes.length !== samples * bytesPerFrame) return null

  return Array.from({ length: samples }, (_, frame) => {
    const points = Array(33).fill(null)
    poseLandmarkIds.forEach((id, index) => {
      const offset = frame * bytesPerFrame + index * 2
      const x = bytes.charCodeAt(offset)
      const y = bytes.charCodeAt(offset + 1)
      if (x !== missing && y !== missing) points[id] = { x: x / 254, y: y / 254 }
    })
    return points
  })
}

export function poseAtTime(frames, seconds) {
  if (!frames?.length) return null
  const index = Math.max(0, Math.min(frames.length - 1, seconds * poseFps))
  const before = frames[Math.floor(index)]
  const after = frames[Math.ceil(index)]
  const amount = index % 1
  if (!amount) return before
  return before.map((p, i) => {
    const q = after[i]
    if (!p || !q) return amount < 0.5 ? p : q
    return { x: p.x + (q.x - p.x) * amount, y: p.y + (q.y - p.y) * amount }
  })
}

export function trackedFrame(frame) {
  return Object.values(trackedSide).some((side) =>
    frame[side[1]] && frame[side[5]] && side.filter((id) => frame[id]).length >= 6)
}

export function poseWindow(frames) {
  if (!frames) return null
  const usable = frames.flatMap((frame, index) => trackedFrame(frame) ? [index] : [])
  return usable.length >= 3 && usable.length / frames.length >= 0.2
    ? { start: usable[0] / poseFps, end: usable.at(-1) / poseFps, coverage: usable.length / frames.length }
    : null
}

export function jointAngle(a, b, c, width, height) {
  if (!a || !b || !c) return null
  const ux = (a.x - b.x) * width
  const uy = (a.y - b.y) * height
  const vx = (c.x - b.x) * width
  const vy = (c.y - b.y) * height
  const lengths = Math.hypot(ux, uy) * Math.hypot(vx, vy)
  if (lengths < 16) return null
  const cosine = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / lengths))
  return Math.acos(cosine) * 180 / Math.PI
}

function verticalAngle(top, bottom, width, height) {
  if (!top || !bottom || Math.hypot((top.x - bottom.x) * width, (top.y - bottom.y) * height) < 4) return null
  return Math.atan2(Math.abs(top.x - bottom.x) * width, (bottom.y - top.y) * height) * 180 / Math.PI
}

export const poseMetricNames = {
  ankle: 'Tobillo',
  knee: 'Rodilla',
  hip: 'Cadera',
  trunk: 'Inclinación del tronco',
  shoulder: 'Hombro',
  elbow: 'Codo',
  wrist: 'Muñeca',
  head: 'Inclinación cabeza–hombro',
}

export function frameAngles(frame, side, width, height) {
  const [ear, shoulder, elbow, wrist, hand, hip, knee, ankle, foot] = trackedSide[side].map((id) => frame[id])
  const angle = (a, b, c) => jointAngle(a, b, c, width, height)
  return {
    ankle: angle(knee, ankle, foot),
    knee: angle(hip, knee, ankle),
    hip: angle(shoulder, hip, knee),
    trunk: verticalAngle(shoulder, hip, width, height),
    shoulder: angle(hip, shoulder, elbow),
    elbow: angle(shoulder, elbow, wrist),
    wrist: angle(elbow, wrist, hand),
    head: verticalAngle(ear, shoulder, width, height),
  }
}

function median(values) {
  return [...values].sort((a, b) => a - b)[1]
}

export function poseReport(frames, width, height) {
  const tracking = poseWindow(frames)
  if (!tracking || !width || !height) return null

  const sides = Object.fromEntries(Object.keys(trackedSide).map((side) => {
    const all = frames.map((frame) => frameAngles(frame, side, width, height))
    const metrics = Object.fromEntries(Object.keys(poseMetricNames).map((key) => {
      const samples = all.flatMap((frame, i) => {
        const value = frame[key]
        if (!Number.isFinite(value)) return []
        const neighbors = [all[i - 1]?.[key], value, all[i + 1]?.[key]]
        return [{ time: i / poseFps, value: neighbors.every(Number.isFinite) ? median(neighbors) : value }]
      })
      const coverage = samples.length / frames.length
      if (samples.length < 3 || coverage < 0.2) return [key, null]
      const min = samples.reduce((best, value) => value.value < best.value ? value : best)
      const max = samples.reduce((best, value) => value.value > best.value ? value : best)
      return [key, { min, max, coverage }]
    }))
    const quality = Object.values(metrics).reduce((sum, metric) => sum + (metric?.coverage ?? 0), 0)
    return [side, { metrics, quality }]
  }))
  return { tracking, sides, preferredSide: sides.left.quality >= sides.right.quality ? 'left' : 'right' }
}
