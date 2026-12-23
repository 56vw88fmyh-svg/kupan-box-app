import assert from 'node:assert/strict'
import { liftCoachReport, markedBarSpeed } from './liftCoaching.js'
import { compactLandmarks, decodeLiftPose, encodeLiftPose } from './liftPose.js'

const geometry = { width: 1000, height: 1000 }
const ids = [11, 13, 15, 23, 25, 27]
const floor = [[550, 480], [550, 600], [550, 720], [440, 640], [590, 700], [500, 880]]
const extended = [[500, 280], [500, 410], [500, 540], [500, 480], [500, 680], [500, 880]]
const turnover = [[500, 280], [620, 300], [680, 260], [500, 480], [500, 680], [500, 880]]
const overhead = [[500, 280], [500, 155], [500, 30], [500, 480], [500, 680], [500, 880]]
const squat = [[500, 530], [500, 400], [500, 270], [440, 730], [590, 690], [500, 880]]
const highCatch = [[500, 350], [500, 225], [500, 100], [465, 550], [545, 710], [500, 880]]
const cleanRack = [[500, 280], [600, 290], [530, 285], [500, 480], [500, 680], [500, 880]]
const cleanCatch = [[500, 530], [600, 540], [530, 535], [440, 730], [590, 690], [500, 880]]
const dip = [[500, 330], [570, 365], [535, 325], [470, 530], [550, 690], [500, 880]]
const earlyArms = [[550, 480], [450, 500], [500, 400], [440, 640], [590, 700], [500, 880]]

function frame(points) {
  const landmarks = []
  points.forEach(([x, y], index) => {
    landmarks[ids[index]] = { x: x / geometry.width, y: y / geometry.height, visibility: 0.95 }
  })
  return compactLandmarks(landmarks)
}

// Key poses interpolated to the same sampling rate and storage format as a clip.
function sequence(poses) {
  const frames = [frame(poses[0])]
  poses.slice(1).forEach((pose, index) => {
    const previous = poses[index]
    for (let step = 1; step <= 4; step++) {
      frames.push(frame(pose.map((point, joint) => point.map((value, axis) =>
        previous[joint][axis] + (value - previous[joint][axis]) * step / 4))))
    }
  })
  return decodeLiftPose(encodeLiftPose(frames))
}

const snatchFrames = sequence([floor, floor, extended, turnover, overhead, squat, squat, overhead, overhead])
const snatch = liftCoachReport(snatchFrames, geometry, 'snatch', 'left')
assert.ok(snatch)
assert.ok(snatch.phases.some(({ label }) => label === 'Recepción'))
assert.ok(snatch.phases.some(({ label }) => label === 'Recuperación'))
assert.ok(snatch.speed.knee > 0)
assert.ok(snatch.speed.hip > 0)
assert.ok(snatch.range.receptionKnee > 40)
assert.ok(!snatch.findings.some(({ title }) => title.includes('Profundidad')))
assert.equal(liftCoachReport(snatchFrames, geometry, 'snatch', 'right'), null)
const power = liftCoachReport(snatchFrames, geometry, 'power-snatch', 'left')
assert.ok(power.findings.some(({ title }) => title.includes('variante power')))

const high = liftCoachReport(sequence([floor, extended, turnover, overhead, highCatch, highCatch, overhead, overhead]), geometry, 'snatch', 'left')
assert.ok(high?.findings.some(({ title }) => title.includes('Profundidad')))
const early = liftCoachReport(sequence([floor, earlyArms, earlyArms, extended, turnover, overhead, squat, overhead]), geometry, 'snatch', 'left')
assert.ok(early?.findings.some(({ title }) => title.includes('flexión anticipada')))
const clean = liftCoachReport(sequence([floor, extended, cleanRack, cleanCatch, cleanCatch, cleanRack, cleanRack]), geometry, 'clean', 'left')
assert.ok(clean?.phases.some(({ label }) => label === 'Recepción'))
assert.ok(!clean.findings.some(({ title }) => title.includes('overhead')))
const jerk = liftCoachReport(sequence([cleanRack, dip, cleanRack, turnover, overhead, highCatch, highCatch, overhead, overhead]), geometry, 'jerk', 'left')
assert.ok(jerk?.phases.some(({ label }) => label === 'Dip'))
assert.ok(jerk?.phases.some(({ label }) => label === 'Drive'))
assert.equal(liftCoachReport(sequence([overhead, overhead, overhead]), geometry, 'snatch', 'left'), null)
assert.equal(liftCoachReport(sequence([floor, floor, floor]), geometry, 'snatch', 'left'), null)
const disconnected = snatchFrames.map((pose, index) => index >= 7 && index <= 12 ? Array(33).fill(null) : pose)
assert.equal(liftCoachReport(disconnected, geometry, 'snatch', 'left'), null)

const bar = { ...geometry, points: [{ x: 0.5, y: 0.8, t: 0 }, { x: 0.5, y: 0.4, t: 0.5 }, { x: 0.5, y: 0.5, t: 1 }],
  calibration: { cm: 100, points: [{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.6 }] } }
assert.ok(Math.abs(markedBarSpeed(bar).value - 1.6) < 1e-6)
assert.equal(markedBarSpeed({ ...bar, calibration: null }), null)
globalThis.console.log('Weightlifting coaching: phases, movement variants, angular velocity, possible faults, missing landmarks and calibrated bar speed OK')
