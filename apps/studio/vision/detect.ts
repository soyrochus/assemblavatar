import { FaceLandmarker, ImageSegmenter } from "@mediapipe/tasks-vision"
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url"
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url"
import faceUrl from "./face.task?url"
import maskUrl from "./subject.tflite?url"
import { hash } from "@av/avatar-format"
import registry from "../../../models/vision.json"
import type { RefPhoto } from "../photos"

const files = { wasmLoaderPath, wasmBinaryPath }
async function asset(url: string, index: number) {
  const res = await fetch(url)
  const data = new Uint8Array(await res.arrayBuffer())
  if (!res.ok || (await hash(data)) !== registry[index].sha256)
    throw Error("The local face tools could not be verified. Please rebuild Studio.")
  return data
}
let initializing: ReturnType<typeof setup> | undefined
async function setup() {
  const face = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetBuffer: await asset(faceUrl, 0), delegate: "CPU" },
    runningMode: "IMAGE",
    canvas: document.createElement("canvas"),
    numFaces: 2,
    outputFaceBlendshapes: true,
  })
  try {
    const segment = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: await asset(maskUrl, 1), delegate: "CPU" },
      runningMode: "IMAGE",
      canvas: document.createElement("canvas"),
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    })
    return { face, segment }
  } catch (e) {
    face.close()
    throw e
  }
}
export const outline = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL.map((e) => e.start)
export const triangles = FaceLandmarker.FACE_LANDMARKS_TESSELATION.map((e) => e.start)
export async function picture(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}
export async function scan(photo: RefPhoto) {
  initializing ??= setup().catch((cause) => {
    initializing = undefined
    throw Error("The local face tools could not start. Check WebGL 2 and WebAssembly support.", {
      cause,
    })
  })
  const { face } = await initializing
  const image = await picture(photo.src)
  const data = face.detect(image)
  if (data.faceLandmarks.length > 1)
    throw Error("This photo shows multiple faces. Crop it to one person before importing.")
  if (!data.faceLandmarks.length)
    throw Error("No clear face found. Try a brighter photo, with the whole face visible.")
  const points = data.faceLandmarks[0].map((p) => ({
    x: p.x * photo.w,
    y: p.y * photo.h,
    z: -p.z * photo.w,
  }))
  const weights: Record<string, number> = {}
  for (const entry of data.faceBlendshapes[0]?.categories ?? [])
    weights[entry.categoryName] = entry.score
  const marks: [number, number][] = [468, 473, 1, 61, 291, 152, 234, 454, 10].map((i) => [
    points[i].x,
    points[i].y,
  ])
  const yaw = (Math.atan2(points[234].z - points[454].z, points[454].x - points[234].x) * 180) / Math.PI
  return { points, marks, weights, yaw }
}
export type Scan = Awaited<ReturnType<typeof scan>>
export async function mask(photo: RefPhoto) {
  const { segment } = await initializing!
  const image = await picture(photo.src)
  const result = segment.segment(image)
  try {
    const m = result.confidenceMasks![0]
    return { data: m.getAsFloat32Array().slice(), w: m.width, h: m.height, image }
  } finally {
    result.close()
  }
}
