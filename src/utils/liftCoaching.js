import { liftMetrics } from './liftAnalysis.js'
import { frameAngles, poseFps } from './liftPose.js'

const landmarks = { left: [11, 13, 15, 23, 25, 27], right: [12, 14, 16, 24, 26, 28] }
const round = (value) => Math.round(value)
const seconds = (value) => Number(value.toFixed(1))
const min = (samples, key) => samples.reduce((best, item) => item[key] < best[key] ? item : best)
const max = (samples, key) => samples.reduce((best, item) => item[key] > best[key] ? item : best)

function median(values) {
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.floor(ordered.length / 2)]
}

// Work in the image plane, using the visible torso as a relative length.
// Missing landmarks split the trajectory; motion is never inferred across gaps.
function motionSegments(frames, side, width, height) {
  const ids = landmarks[side]
  const lengths = frames.flatMap((frame) => {
    const shoulder = frame[ids[0]]
    const hip = frame[ids[3]]
    if (!shoulder || !hip) return []
    const length = Math.hypot((shoulder.x - hip.x) * width, (shoulder.y - hip.y) * height)
    return length >= Math.min(width, height) * 0.08 ? [length] : []
  })
  if (!lengths.length) return []
  const scale = median(lengths)
  const raw = frames.map((frame, index) => {
    const [shoulder, elbow, wrist, hip, knee, ankle] = ids.map((id) => frame[id])
    if (!shoulder || !elbow || !wrist || !hip || !knee || !ankle) return null
    const angles = frameAngles(frame, side, width, height)
    if (!['knee', 'hip', 'trunk', 'shoulder', 'elbow'].every((key) => Number.isFinite(angles[key]))) return null
    return {
      time: index / poseFps,
      knee: angles.knee,
      hip: angles.hip,
      trunk: angles.trunk,
      elbow: angles.elbow,
      shoulder: angles.shoulder,
      ankle: angles.ankle,
      wristAboveShoulder: (shoulder.y - wrist.y) * height / scale,
      wristHeight: (ankle.y - wrist.y) * height / scale,
      hipHeight: (ankle.y - hip.y) * height / scale,
      hipAboveKnee: (knee.y - hip.y) * height / scale,
      wristAboveElbow: (elbow.y - wrist.y) * height / scale,
    }
  })
  const segments = []
  let segment = []
  raw.forEach((sample, index) => {
    if (!sample) {
      if (segment.length) segments.push(segment)
      segment = []
      return
    }
    const smoothed = { ...sample }
    if (raw[index - 1] && raw[index + 1]) {
      Object.keys(sample).filter((key) => key !== 'time').forEach((key) => {
        const neighbors = [raw[index - 1][key], sample[key], raw[index + 1][key]]
        if (neighbors.every(Number.isFinite)) smoothed[key] = median(neighbors)
      })
    }
    smoothed.extension = (smoothed.knee + smoothed.hip) / 2
    segment.push(smoothed)
  })
  if (segment.length) segments.push(segment)
  return segments
}

function findLift(segments, jerk, overhead) {
  const target = overhead ? 0.4 : -0.22
  for (const samples of segments) {
    for (let reachIndex = 4; reachIndex < samples.length; reachIndex++) {
      const reach = samples[reachIndex]
      if (reach.wristAboveShoulder < target || samples[reachIndex - 1].wristAboveShoulder >= target) continue
      const before = samples.slice(Math.max(0, reachIndex - 35), reachIndex - 2)
      const lower = before.filter((item) => jerk
        ? item.wristAboveShoulder >= -0.55 && item.wristAboveShoulder <= 0.25
        : item.wristAboveShoulder <= -0.55)
      if (!lower.length) continue
      const startKey = jerk ? 'knee' : 'wristHeight'
      const lowest = min(lower, startKey)
      const start = lower.filter((item) => item[startKey] <= lowest[startKey] + (jerk ? 2 : 0.03)).at(-1)
      const fromStart = samples.indexOf(start)
      const drive = samples.slice(fromStart, Math.min(samples.length, reachIndex + 4))
      const peak = max(drive, 'extension')
      if (peak.time - start.time < 0.2
        || reach.wristHeight - start.wristHeight < (jerk ? 0.3 : 0.55)
        || Math.max(peak.knee - start.knee, peak.hip - start.hip) < 18) continue
      // Earliest frame near maximal combined extension prevents a later hold
      // at full extension from being confused with the initial upward drive.
      const extension = drive.find((item) => item.extension >= peak.extension - 3)
      const extensionIndex = samples.indexOf(extension)
      const reception = samples.slice(Math.max(extensionIndex + 1, reachIndex - 1), reachIndex + 14)
        .filter((item) => item.wristAboveShoulder >= target - 0.15)
      const bent = reception.filter((item) => extension.knee - item.knee >= 12 || extension.hip - item.hip >= 14)
      const consecutive = bent.filter((item, index) =>
        bent[index + 1]?.time - item.time < 0.11 || item.time - bent[index - 1]?.time < 0.11)
      const catchSample = consecutive.length >= 2 ? min(consecutive, 'knee') : null
      const after = catchSample ? samples.slice(samples.indexOf(catchSample) + 1) : []
      const recovered = after.find((item, index) => {
        const hold = after.slice(index, index + 3)
        return hold.length === 3 && hold.every((frame) =>
          frame.extension >= extension.extension - 12 && frame.wristAboveShoulder >= target - 0.15)
      })
      return { samples, start, extension, reach, catchSample, recovered }
    }
  }
  return null
}

function peakExtensionSpeed(samples, key) {
  // Use 200 ms windows to reduce quantization and frame-to-frame jitter.
  const rates = samples.slice(2).map((sample, index) =>
    (sample[key] - samples[index][key]) / (sample.time - samples[index].time))
  return rates.length ? Math.max(0, ...rates) : null
}

const observation = (title, detail, tip, sample) => ({ title, detail, tip, time: sample?.time ?? null })
const ankleDetail = (sample) => Number.isFinite(sample.ankle) ? ` · tobillo ${round(sample.ankle)}°` : ''

function reviewLift(lift, movement) {
  const jerk = movement === 'jerk'
  const overhead = jerk || movement.includes('snatch')
  const power = movement.includes('power')
  const hang = movement.includes('hang')
  const { samples, start, extension, reach, catchSample, recovered } = lift
  const drive = samples.filter((item) => item.time >= start.time && item.time <= extension.time)
  const findings = []
  const positives = []
  const phases = [
    { label: jerk ? 'Dip' : hang ? 'Inicio desde hang' : 'Inicio del tirón', time: start.time,
      detail: `Rodilla ${round(start.knee)}° · cadera ${round(start.hip)}°${ankleDetail(start)} · tronco ${round(start.trunk)}° respecto de la vertical`,
      cue: jerk ? 'Flexiona con el peso repartido en los pies y el tronco alto.'
        : hang ? 'Mantén tensión en la espalda y presión en los pies al salir del hang.'
          : 'Empuja el suelo y mantén la barra próxima al cuerpo durante la salida.' },
    { label: jerk ? 'Drive' : 'Extensión del tirón', time: extension.time,
      detail: `Rodilla ${round(extension.knee)}° · cadera ${round(extension.hip)}°`,
      cue: jerk ? 'Impulsa primero con las piernas y entra debajo de la barra.' : 'Termina la extensión de piernas y cadera antes de tirar con los brazos.' },
    { label: overhead ? 'Transición overhead' : 'Transición al rack', time: reach.time,
      detail: `Codo ${round(reach.elbow)}°`,
      cue: overhead ? 'Entra rápido bajo la barra y fija los brazos.' : 'Gira los codos hacia adelante y recibe sobre los hombros.' },
  ]

  if (extension.knee < 150 || (!jerk && extension.hip < 145)) {
    findings.push(observation('Extensión de piernas y cadera por revisar',
      `Durante el impulso se observa rodilla a ${round(extension.knee)}° y cadera a ${round(extension.hip)}°.`,
      'Practica tirones o drives con carga liviana. Busca completar el impulso antes de cambiar de dirección.', extension))
  } else {
    positives.push(observation('Extensión de piernas visible',
      `La rodilla alcanza ${round(extension.knee)}° durante el impulso.`, null, extension))
  }

  if (!jerk) {
    const early = drive.filter((item) => item.time < extension.time && item.elbow <= start.elbow - 25
      && item.extension < extension.extension - 12)
    if (early.length >= 2) {
      findings.push(observation('Posible flexión anticipada de brazos',
        `El codo se flexiona ${round(start.elbow - early[0].elbow)}° antes de la mayor extensión de piernas y cadera.`,
        'Mantén los brazos largos en el tirón. Empuja el suelo, termina la extensión y después entra bajo la barra.', early[0]))
    }
    const forward = drive.filter((item) => item.trunk >= start.trunk + 15 && item.hipHeight >= start.hipHeight + 0.2)
    if (forward.length >= 2) {
      findings.push(observation('El tronco se inclina durante la subida',
        `Mientras sube la cadera, la inclinación aumenta ${round(forward[0].trunk - start.trunk)}°.`,
        'Mantén tensión dorsal, eleva el pecho junto con la cadera y revisa la salida con una carga liviana.', forward[0]))
    }
  } else if (start.trunk > 18) {
    findings.push(observation('Dirección del dip por revisar',
      `Al fondo de la flexión, el tronco se inclina ${round(start.trunk)}° respecto de la vertical.`,
      'Practica dip y drive controlados con el tronco alto y la presión distribuida en los pies.', start))
  }

  if (catchSample) {
    phases.push({
      label: 'Recepción',
      time: catchSample.time,
      detail: `Rodilla ${round(catchSample.knee)}° · cadera ${round(catchSample.hip)}°${ankleDetail(catchSample)} · tronco ${round(catchSample.trunk)}° respecto de la vertical · codo ${round(catchSample.elbow)}°`,
      cue: overhead ? 'Recibe con brazos firmes y controla la posición al caer.' : 'Recibe con los codos altos y el pecho firme.',
    })
    if (overhead && catchSample.elbow < 150) {
      findings.push(observation('Fijación overhead por revisar',
        `En la recepción, el codo visible está a ${round(catchSample.elbow)}°.`,
        jerk ? 'Busca entrar bajo la barra con brazos firmes. Practica el jerk de técnica con poca carga.'
          : 'Practica snatch balance con carga liviana, fijando los brazos al recibir.', catchSample))
    } else if (!overhead && catchSample.shoulder < 60 && catchSample.wristAboveElbow > 0.25) {
      findings.push(observation('Posibles codos bajos en el rack',
        'En la recepción, el brazo visible queda bajo y el codo por debajo de la muñeca.',
        'Acerca la barra a los hombros y gira los codos rápido hacia adelante. Practica el rack con barra liviana.', catchSample))
    }
    if (!jerk && !power && catchSample.hipAboveKnee > 0.2 && catchSample.knee > 110) {
      findings.push(observation('Profundidad de recepción por revisar',
        `La cadera permanece por encima de la rodilla y esta llega a ${round(catchSample.knee)}° en la recepción detectada.`,
        'Si buscas la variante completa en sentadilla, practica recibir más abajo de forma progresiva y estable.', catchSample))
    } else if (!jerk && power && catchSample.hipAboveKnee < -0.1 && catchSample.knee < 100) {
      findings.push(observation('Recepción profunda para la variante power',
        `La cadera visible desciende por debajo de la rodilla, con una flexión de ${round(catchSample.knee)}°.`,
        'Si entrenas power, ajusta la carga para poder recibir por encima de la paralela y mantener el control.', catchSample))
    }
  } else {
    findings.push(observation('Revisa el cambio de dirección y la recepción',
      'Se observa el impulso y la llegada de los brazos, pero la flexión de recepción no se distingue con claridad.',
      'Revisa ese instante en cámara lenta y practica una entrada rápida y controlada bajo la barra.', reach))
  }

  if (recovered) {
    phases.push({ label: 'Recuperación', time: recovered.time,
      detail: `Rodilla ${round(recovered.knee)}° · cadera ${round(recovered.hip)}°`,
      cue: jerk ? 'Recupera los pies de forma controlada antes de bajar la barra.' : 'Completa la subida y controla la postura final.' })
  } else if (catchSample) {
    findings.push(observation('Recuperación por confirmar', 'El tramo visible no permite confirmar una recuperación mantenida en la posición final.',
      'Termina el intento con control y mantén la posición final un instante para que quede registrada.', catchSample))
  }
  return {
    phases: phases.sort((a, b) => a.time - b.time), findings, positives,
    speed: {
      driveSeconds: seconds(extension.time - start.time),
      knee: peakExtensionSpeed(drive, 'knee'),
      hip: peakExtensionSpeed(drive, 'hip'),
      receptionSeconds: catchSample ? seconds(catchSample.time - extension.time) : null,
    },
    range: {
      knee: round(extension.knee - start.knee),
      hip: round(extension.hip - start.hip),
      receptionKnee: catchSample ? round(extension.knee - catchSample.knee) : null,
      receptionHip: catchSample ? round(extension.hip - catchSample.hip) : null,
    },
  }
}

export function liftCoachReport(frames, analysis, movement, side) {
  if (!frames?.length || !analysis.width || !analysis.height || !landmarks[side] || !movement) return null
  const jerk = movement === 'jerk'
  const overhead = jerk || movement.includes('snatch')
  const segments = motionSegments(frames, side, analysis.width, analysis.height)
  const lift = findLift(segments, jerk, overhead)
  return lift ? reviewLift(lift, movement) : null
}

export function markedBarSpeed(analysis) {
  const metrics = liftMetrics(analysis)
  if (!metrics || !(metrics.rise > 0)) return null
  const first = analysis.points[0]
  const highest = min(analysis.points, 'y')
  const elapsed = highest.t - first.t
  return elapsed >= 0.2 ? { value: metrics.rise / 100 / elapsed, elapsed } : null
}
