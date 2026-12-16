import * as T from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { AvatarRuntime } from "@av/runtime"
import { baseline, type Avatar } from "@av/avatar-format"
import { fitLegacyPortrait } from "./legacy"
export { portraitMotion } from "./lips"
export { Surface } from "./surface"
export { portraitMouth } from "./mouth"
export type SceneOptions = {
  expression: Float32Array
  wire?: boolean
  yaw?: number
  zoom?: number
  fixed?: boolean
  tilt?: number
}
type Layer = {
  root: T.Group
  meshes: [T.Mesh, number][]
  runtime: AvatarRuntime
  size: number
  portrait: boolean
}
function cleanup(layer: Layer) {
  layer.runtime.dispose()
  for (const [mesh] of layer.meshes) {
    mesh.geometry.dispose()
    const m = mesh.material as T.MeshStandardMaterial
    if (m.map) {
      m.map.dispose()
      ;(m.map.image as ImageBitmap)?.close?.()
    }
    m.dispose()
  }
}
async function load(avatar: Avatar) {
  const manager = new T.LoadingManager()
  let textureFailed = false
  manager.onError = () => {
    textureFailed = true
  }
  manager.setURLModifier((path) => {
    if (!path.startsWith("blob:")) throw Error("EXTERNAL_RESOURCE")
    return path
  })
  const gltf = await new GLTFLoader(manager).parseAsync(avatar.glb.slice().buffer, "")
  // GLTFLoader may resolve after a failed texture request, leaving a blank face.
  if (textureFailed) throw Error("The avatar texture could not be loaded.")
  const portrait = avatar.assets.some((a) => a.id === "av-portrait-1")
  const studioPortrait = portrait && gltf.asset.generator === "Assemblavatar Portrait"
  const meshes: [T.Mesh, number][] = []
  const root = new T.Group()
  root.add(gltf.scene)
  gltf.scene.traverse((obj) => {
    if (obj instanceof T.Mesh) {
      const assoc = gltf.parser.associations.get(obj)
      if (assoc?.meshes === undefined) throw Error("Missing binding")
      // Both the photographic face and the fitted mouth have baked lighting.
      const mouth = studioPortrait && assoc.meshes === 0 && obj.name === "Head"
      if ((portrait && obj.material.map) || mouth) {
        const material = obj.material
        obj.material = new T.MeshBasicMaterial({
          alphaTest: material.alphaTest,
          alphaToCoverage: true,
          map: material.map,
          side: T.DoubleSide,
          vertexColors: material.vertexColors,
        })
        material.dispose()
      }
      meshes.push([obj, assoc.meshes])
    }
  })
  if (
    studioPortrait &&
    avatar.controls.channels.length === baseline.length &&
    avatar.controls.channels.every(
      ({ id, targets }, i) =>
        id === baseline[i] &&
        targets.length === (avatar.counts[0] ? 2 : 1) &&
        targets.every(([mesh, index, gain], k) => mesh === 1 - k && index === i && gain === 1),
    )
  )
    fitLegacyPortrait(meshes)
  const box = new T.Box3().setFromObject(root, true)
  const ext = box.getSize(new T.Vector3())
  if (!Number.isFinite(ext.length()) || Math.min(ext.x, ext.y) <= 0) throw Error("Empty head")
  const center = box.getCenter(new T.Vector3())
  const bust = avatar.assets.some((a) => a.id === "av-mira-1")
  if (bust) center.y = box.max.y - ext.y * 0.44
  if (portrait) center.y += ext.y * 0.036
  gltf.scene.position.sub(center)
  return {
    root,
    portrait,
    meshes,
    size: Math.max(ext.y * (bust ? 0.9 : portrait ? 0.94 : 1.13), ext.x * 0.95),
    runtime: new AvatarRuntime(avatar),
  }
}
export class Viewport {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(26, 1, 0.002, 100)
  private pivot = new T.Group()
  private id = 0
  private layer?: Layer
  private drag: { x: number; y: number } | null = null
  private rotation = new T.Euler()
  private zoom = 1
  private frame = 0
  private disposed = false
  private reduce = matchMedia("(prefers-reduced-motion: reduce)")
  private size = new T.Vector2()
  private controller = new AbortController()
  private now = performance.now()
  private width = 0
  private height = 0
  private observer: ResizeObserver
  get runtime() {
    return this.layer?.runtime
  }
  constructor(
    private canvas: HTMLCanvasElement,
    private options: () => SceneOptions,
    private cursor: () => number | null,
    loss: () => void,
  ) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.scene.add(new T.HemisphereLight(0xfff8ff, 0xffd5e0, 1.71), this.pivot)
    const key = new T.DirectionalLight(0xfff0db, 2.14),
      rim = new T.DirectionalLight(0xe4ddff, 3.8)
    key.position.set(-4, 6, 6)
    rim.position.set(3, 3, -4)
    this.scene.add(key, rim)
    const signal = this.controller.signal
    canvas.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault()
        loss()
      },
      { signal },
    )
    canvas.addEventListener(
      "pointerdown",
      (e) => {
        if (this.options().fixed) return
        this.drag = { x: e.clientX, y: e.clientY }
        canvas.setPointerCapture(e.pointerId)
      },
      { signal },
    )
    canvas.addEventListener(
      "pointermove",
      (e) => {
        if (!this.drag || !e.buttons) return
        this.rotation.y += (e.clientX - this.drag.x) * 0.009
        this.rotation.x = T.MathUtils.clamp(
          this.rotation.x + (e.clientY - this.drag.y) * 0.007,
          -1.3,
          1.3,
        )
        this.drag = { x: e.clientX, y: e.clientY }
      },
      { signal },
    )
    canvas.addEventListener(
      "lostpointercapture",
      () => {
        this.drag = null
      },
      { signal },
    )
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (this.options().fixed || e.ctrlKey) return
        e.preventDefault()
        this.zoom = T.MathUtils.clamp(this.zoom * Math.exp(-e.deltaY * 0.001), 0.65, 2.5)
      },
      { passive: false, signal },
    )
    this.observer = new ResizeObserver(([entry]) => {
      this.width = entry.contentRect.width
      this.height = entry.contentRect.height
    })
    this.observer.observe(canvas)
    this.loop()
  }
  reset() {
    this.zoom = 1
    this.rotation.set(0, 0, 0)
  }
  async replace(a: Avatar, active: () => boolean = () => true) {
    if (this.layer?.runtime.avatar.glb === a.glb) return
    const id = ++this.id,
      layer = await load(a)
    if (this.disposed || id !== this.id || !active()) {
      cleanup(layer)
      throw Error("CANCELLED")
    }
    const old = this.layer
    if (old) this.pivot.remove(old.root)
    this.pivot.add(layer.root)
    this.layer = layer
    layer.runtime.begin(0, 48000)
    try {
      this.draw()
    } catch (err) {
      this.pivot.remove(layer.root)
      cleanup(layer)
      this.layer = old
      if (old) this.pivot.add(old.root)
      throw err
    }
    if (old) cleanup(old)
  }
  private draw() {
    const l = this.layer,
      w = this.width || this.canvas.clientWidth,
      h = this.height || this.canvas.clientHeight
    if (!l || !w || !h || document.hidden) return
    this.renderer.getSize(this.size)
    if (this.size.x !== w || this.size.y !== h) this.renderer.setSize(w, h, false)
    const o = this.options()
    const frame = l.runtime.sample({
      epoch: l.runtime.epoch,
      expression: o.expression,
      sceneTimeMs: performance.now() - this.now,
      audibleSample: this.cursor(),
      reducedMotion: this.reduce.matches || !!o.fixed,
    })
    l.root.quaternion.fromArray(frame.headRotation)
    this.pivot.rotation.set(this.rotation.x, this.rotation.y + (o.yaw ?? 0), o.tilt ?? 0)
    for (const [mesh, index] of l.meshes) {
      const weights = frame.weights[index]
      for (let i = 0; i < weights.length; i++) mesh.morphTargetInfluences![i] = weights[i]
      const m = mesh.material as T.MeshStandardMaterial
      m.wireframe = !!o.wire
    }
    this.camera.aspect = w / h
    this.camera.near = l.size * 0.05
    this.camera.far = l.size * 20
    this.camera.fov = l.portrait ? 8 : 26
    this.camera.position.z =
      (l.size * (l.portrait ? 7.72 : 2.35)) / Math.min(1, this.camera.aspect * 1.35)
    this.camera.zoom = (o.zoom ?? 1) * this.zoom
    this.camera.updateProjectionMatrix()
    this.renderer.render(this.scene, this.camera)
  }
  private loop = () => {
    if (!this.disposed) {
      this.frame = requestAnimationFrame(this.loop)
      this.draw()
    }
  }
  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.controller.abort()
    this.observer.disconnect()
    if (this.layer) cleanup(this.layer)
    this.renderer.dispose()
  }
}
