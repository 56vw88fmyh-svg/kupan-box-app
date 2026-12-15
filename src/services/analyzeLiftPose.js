import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { compactLandmarks, decodeLiftPose, encodeLiftPose, poseFps, poseMaxFrames, poseWindow } from '../utils/liftPose.js'
import { openLiftVideo, seekLiftFrame } from './liftVideoMedia.js'

let visionFiles

export async function analyzeLiftPose(file, duration, signal, progress) {
  const { video, close } = await openLiftVideo(file, signal)
  let detector
  try {
    visionFiles ??= FilesetResolver.forVisionTasks('/pose/wasm')
      .catch((error) => { visionFiles = null; throw error })
    const files = await visionFiles
    signal.throwIfAborted()
    detector = await PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/pose/landmarker-lite-v1.task', delegate: 'CPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })

    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    const frameCount = Math.min(poseMaxFrames, Math.floor(Math.max(0, duration - 0.06) * poseFps) + 1)
    const frames = []
    const blank = compactLandmarks()
    for (let index = 0; index < frameCount; index++) {
      signal.throwIfAborted()
      const time = index / poseFps
      try {
        await seekLiftFrame(video, time, signal)
      } catch (error) {
        if (signal.aborted || index < 3 || time < duration - 0.25) throw error
        break
      }
      if (!video.videoWidth || video.readyState < 2) {
        frames.push(blank)
      } else {
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        const result = detector.detectForVideo(canvas, Math.round(time * 1000))
        frames.push(compactLandmarks(result.landmarks[0]))
      }
      progress(Math.round((index + 1) / frameCount * 100))
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    }
    const pose = encodeLiftPose(frames)
    return poseWindow(decodeLiftPose(pose)) ? pose : null
  } finally {
    detector?.close()
    close()
  }
}
