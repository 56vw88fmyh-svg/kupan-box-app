import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const modelUrl = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
const expectedDigest = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function prepareLiftPose(directory) {
  await mkdir(directory, { recursive: true })
  const packageRoot = dirname(require.resolve('@mediapipe/tasks-vision'))
  await cp(join(packageRoot, 'wasm'), join(directory, 'wasm'), { recursive: true })

  const destination = join(directory, 'landmarker-lite-v1.task')
  const local = await readFile(destination).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (local && digest(local) === expectedDigest) return

  const response = await globalThis.fetch(modelUrl, { signal: globalThis.AbortSignal.timeout(45000) })
  if (!response.ok) throw new Error(`No se pudo descargar el modelo de postura de KUPAN (HTTP ${response.status}).`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (digest(bytes) !== expectedDigest) throw new Error('El archivo del modelo de postura no coincide con la versión verificada.')
  const temporary = `${destination}.${randomUUID()}.part`
  try {
    await writeFile(temporary, bytes)
    await rename(temporary, destination)
  } finally {
    await rm(temporary, { force: true })
  }
}
