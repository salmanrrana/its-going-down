import * as THREE from 'three'
import { FIXED_STEP_SECONDS, MAX_CATCH_UP_STEPS } from '../core/fixed-step'
import { clamp, lerp } from '../core/math'
import type { GameSnapshot, GameView, SprayEffect } from './contracts'
import { interpolateRenderState } from './render-state'
import type { LevelDef } from './types'
import { createProp, type ModelKind } from '../rendering/models'
import { createRiderVisual, type RiderVisual } from '../rendering/rider'
import {
  chaseFieldOfView,
  getChaseCameraPose,
  smoothCameraHeight,
} from '../rendering/camera'
import {
  coursePitchAt,
  courseColumnAt,
  courseRowAt,
  CROSS_SECTION,
  REAR_SEGMENTS,
  sampleCourse,
  surfaceHeight,
  surfaceOffset,
  WORLD_SCALE,
  VISIBLE_SEGMENTS,
  type CoursePoint,
} from '../rendering/course'
import { createNoiseTexture } from '../rendering/noise'
import { Environment } from '../rendering/environment'
import {
  detectRenderQuality,
  pixelRatioForViewport,
} from '../rendering/quality'
import { SurfaceMaterial } from '../rendering/surface-material'
import { SpraySystem } from '../rendering/spray'
import { TrafficVisuals } from '../rendering/traffic'
import { WeatherSystem } from '../rendering/weather'
import { SEGMENT_LENGTH, type Segment } from './track'
export { PLAYER_HALF_WIDTH } from './constants'

const ROWS = VISIBLE_SEGMENTS + REAR_SEGMENTS
const TERRAIN_VERTICES = (ROWS + 1) * CROSS_SECTION.length
const PROP_CAPACITY = 180
const HOUSE_TINTS = [
  '#ffd5bb',
  '#afe3eb',
  '#ff9a88',
  '#f6c7da',
  '#ffe189',
  '#a3cdb7',
  '#fff9ed',
].map((tint) => new THREE.Color(tint))

/** Keep rendered motion in step with the simulation's full catch-up window. */
export function renderMotionDelta(elapsed: number): number {
  return clamp(elapsed, 0, FIXED_STEP_SECONDS * MAX_CATCH_UP_STEPS)
}

/** High-detail browser renderer with bounded quality settings for mobile GPUs. */
export class Renderer implements GameView {
  private readonly gpu: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(62, 1, 0.5, 1000)
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.76,
    metalness: 0.015,
  })
  private readonly quality = detectRenderQuality()
  private readonly noise = createNoiseTexture()
  private readonly surface = new SurfaceMaterial(this.noise)
  private readonly environment = new Environment(this.quality, this.noise)
  private readonly weather: WeatherSystem
  private readonly terrainGeometry = new THREE.BufferGeometry()
  private readonly positions = new Float32Array(TERRAIN_VERTICES * 3)
  private readonly surfaceCoords = new Float32Array(TERRAIN_VERTICES * 2)
  private readonly road: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >
  private readonly pools = new Map<ModelKind, THREE.InstancedMesh>()
  private readonly points: CoursePoint[] = []
  private readonly transform = new THREE.Object3D()
  private readonly cameraTarget = new THREE.Vector3()
  private readonly spray = new SpraySystem(this.quality)
  private readonly traffic = new TrafficVisuals(
    this.scene,
    this.quality.tier === 'desktop',
  )
  private rider: RiderVisual | null = null
  private level: LevelDef | null = null
  private snapshot: GameSnapshot | null = null
  private frozenFrame: GameSnapshot | null = null
  private width = 0
  private height = 0
  private pixelRatio = 1
  private readonly reducedMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)',
  )
  private contextLost = false
  private cameraReady = false
  private cameraTime = 0
  private readonly notice = document.createElement('div')

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.gpu = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    this.gpu.outputColorSpace = THREE.SRGBColorSpace
    this.gpu.toneMapping = THREE.ACESFilmicToneMapping
    this.gpu.toneMappingExposure = 1.08
    this.gpu.shadowMap.enabled = true
    this.gpu.shadowMap.type = THREE.PCFShadowMap
    this.weather = new WeatherSystem(this.quality, this.reducedMotion.matches)
    this.terrainGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    )
    this.terrainGeometry.setAttribute(
      'uv',
      new THREE.BufferAttribute(this.surfaceCoords, 2).setUsage(
        THREE.DynamicDrawUsage,
      ),
    )
    // Match surfaceHeight's diagonal. Shared vertices keep lighting smooth across rows.
    const columns = CROSS_SECTION.length
    const indices: number[] = []
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < columns - 1; col++) {
        const a = row * columns + col
        const b = a + columns
        indices.push(a, a + 1, b, b, a + 1, b + 1)
      }
    }
    this.terrainGeometry.setIndex(indices)
    this.road = new THREE.Mesh(this.terrainGeometry, this.surface.material)
    this.road.frustumCulled = false
    this.road.receiveShadow = true
    this.scene.add(
      this.environment.root,
      this.road,
      this.spray.points,
      this.weather.points,
    )
    this.notice.className = 'graphics-notice'
    this.notice.hidden = true
    this.notice.setAttribute('role', 'alert')
    this.notice.textContent = 'Graphics paused. Reconnecting…'
    this.canvas.after(this.notice)
    canvas.addEventListener('webglcontextlost', this.onContextLost)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
  }

  private onContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
    this.notice.hidden = false
    // The app owns pause/resume, including its timing reset and accessible dialog.
    window.dispatchEvent(new Event('game-graphics-lost'))
  }
  private onContextRestored = (): void => {
    this.contextLost = false
    this.frozenFrame = null
    this.notice.hidden = true
  }

  /** Keep the lens and framebuffer matched to the live canvas. */
  resize(): void {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (!w || !h || (w === this.width && h === this.height)) return
    this.frozenFrame = null
    this.width = w
    this.height = h
    this.pixelRatio = pixelRatioForViewport(this.quality, w, h)
    this.gpu.setPixelRatio(this.pixelRatio)
    this.gpu.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.fov = chaseFieldOfView(this.camera.aspect)
    this.camera.updateProjectionMatrix()
  }

  private loadLevel(level: LevelDef): void {
    this.pools.forEach((pool) => {
      this.scene.remove(pool)
      pool.geometry.dispose()
      pool.dispose()
    })
    this.pools.clear()
    this.traffic.dispose()
    if (this.rider) {
      this.scene.remove(this.rider.root)
      this.rider.dispose()
    }
    this.cameraReady = false
    this.level = level
    this.scene.background = new THREE.Color(level.palette.skyBottom)
    this.scene.fog = new THREE.Fog(level.palette.fog, 56, 278)
    this.environment.configure(level)
    this.surface.configure(level)
    this.weather.configure(level)
    this.rider = createRiderVisual(level.id, level.physics.bob)
    this.scene.add(this.rider.root)
    this.spray.configure(level)
    const kinds = new Set<ModelKind>([
      ...level.scenery,
      ...level.obstacles,
      'coin',
      'ramp',
      'gate',
    ])
    if (kinds.has('building')) kinds.add('distantBuilding')
    if (kinds.has('pine')) kinds.add('distantPine')
    for (const kind of kinds) {
      const pool = new THREE.InstancedMesh(
        createProp(kind, level, this.quality.tier === 'mobile'),
        this.material,
        PROP_CAPACITY,
      )
      pool.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      pool.frustumCulled = false
      pool.castShadow = kind !== 'distantBuilding' && kind !== 'distantPine'
      pool.receiveShadow = true
      pool.count = 0
      this.pools.set(kind, pool)
      this.scene.add(pool)
    }
  }

  private place(
    kind: ModelKind,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = sx,
    sz = sx,
    yaw = 0,
    pitch = 0,
    tint?: THREE.Color,
  ): void {
    const pool = this.pools.get(kind)
    if (!pool || pool.count >= PROP_CAPACITY) return
    this.transform.position.set(x, y, z)
    this.transform.rotation.set(pitch, yaw, 0, 'YXZ')
    this.transform.scale.set(sx, sy, sz)
    this.transform.updateMatrix()
    if (tint) pool.setColorAt(pool.count, tint)
    pool.setMatrixAt(pool.count++, this.transform.matrix)
  }

  private placeScenery(row: number, segment: Segment, level: LevelDef): void {
    const point = this.points[row]
    const distant = point.z < (this.quality.tier === 'mobile' ? -72 : -118)
    for (const { kind, x, scale } of segment.scenery) {
      const side = Math.sign(x)
      const worldX = point.x + x * WORLD_SCALE
      const cross = x / segment.width
      const y = this.rowHeight(row, cross)
      switch (kind) {
        case 'building': {
          const block = level.id === 'skateboard'
          const tint =
            HOUSE_TINTS[(point.index + Number(side > 0)) % HOUSE_TINTS.length]
          this.place(
            distant || Math.abs(cross) > 2 ? 'distantBuilding' : kind,
            worldX,
            y,
            point.z,
            block ? 1.52 : 1.68,
            scale,
            block ? 1.48 : 2.1,
            0,
            0,
            tint,
          )
          break
        }
        case 'barrier': {
          // Span the six rows between posts, following the bend and the grade.
          const prev = this.points[row - 3]
          const next = this.points[row + 3]
          const dx = next.x - prev.x
          const dy =
            this.rowHeight(row + 3, cross) - this.rowHeight(row - 3, cross)
          const dz = prev.z - next.z
          this.place(
            kind,
            worldX,
            y,
            point.z,
            1,
            1,
            Math.hypot(dx, dy, dz) / dz,
            -Math.atan2(dx, dz),
            Math.atan2(dy, Math.hypot(dx, dz)),
          )
          break
        }
        default: {
          let yaw = point.index * 0.27
          if (kind === 'grandstand') yaw = (-side * Math.PI) / 2
          if (kind === 'streetlight' || kind === 'flag')
            yaw = side > 0 ? Math.PI : 0
          if (kind === 'chalet') yaw = -side * 0.56
          if (kind === 'sail') yaw = 0.85
          this.place(
            kind === 'pine' && distant ? 'distantPine' : kind,
            worldX,
            y,
            point.z,
            scale,
            scale,
            scale,
            yaw,
          )
        }
      }
    }
  }

  private terrain(level: LevelDef, time: number): void {
    const width = level.roadWidth * WORLD_SCALE
    const start = this.points[REAR_SEGMENTS].index - REAR_SEGMENTS
    let vertex = 0
    for (let row = 0; row <= ROWS; row++) {
      const point = this.points[row]
      for (const cross of CROSS_SECTION) {
        const x = cross * width
        this.positions[vertex * 3] = point.x + x
        this.positions[vertex * 3 + 1] =
          point.y + surfaceOffset(level, point.index, cross, time)
        this.positions[vertex * 3 + 2] = point.z
        this.surfaceCoords[vertex * 2] = x
        this.surfaceCoords[vertex * 2 + 1] =
          (start + row) * SEGMENT_LENGTH * WORLD_SCALE
        vertex++
      }
    }
    this.terrainGeometry.computeVertexNormals()
    this.terrainGeometry.getAttribute('position').needsUpdate = true
    this.terrainGeometry.getAttribute('uv').needsUpdate = true
  }

  /** Ground a prop directly on the two vertices beneath it in this row. */
  private rowHeight(row: number, cross: number): number {
    const column = courseColumnAt(cross)
    const col = Math.min(Math.floor(column), CROSS_SECTION.length - 2)
    const index = (row * CROSS_SECTION.length + col) * 3 + 1
    return lerp(this.positions[index], this.positions[index + 3], column - col)
  }

  handleEffect(effect: SprayEffect): void {
    if (!this.reducedMotion.matches) this.spray.enqueue(effect)
  }

  /** The view animates on interpolated time in render; ticks only deliver events. */
  update(_dt: number): void {}

  /** Draw riders, scenery and effects from the same interpolated course position. */
  render(previous: GameSnapshot, current: GameSnapshot, alpha: number): void {
    if (this.contextLost || !this.width || current === this.frozenFrame) return
    if (current.level !== this.level) this.loadLevel(current.level)
    const resetCamera =
      current.track !== this.snapshot?.track ||
      current.position < (this.snapshot?.position ?? 0)
    if (resetCamera) {
      this.spray.reset()
      this.rider?.reset()
      this.traffic.reset()
      // Render-only randomness: each run gets a different sky without touching the simulation.
      this.environment.startRun((Math.random() * 0x1_0000_0000) >>> 0)
    }
    this.snapshot = current
    const s = interpolateRenderState(previous, current, alpha)
    const elapsed =
      this.cameraReady && !resetCamera ? s.time - this.cameraTime : 0
    const delta = renderMotionDelta(elapsed)
    const level = current.level
    const ground = sampleCourse(current.track, s.position, this.points)
    this.terrain(level, s.time)
    this.pools.forEach((pool) => {
      pool.count = 0
    })
    const width = level.roadWidth * WORLD_SCALE
    for (let i = REAR_SEGMENTS - 5; i < this.points.length - 3; i++) {
      const p = this.points[i]
      const seg = current.track.segments[p.index]
      if (p.z > 8 || p.z < -255) continue
      if (p.index === this.points[i + 1].index) continue
      this.placeScenery(i, seg, level)
      for (const prop of seg.obstacles) {
        if (prop.spent) continue
        this.place(
          prop.kind,
          p.x + prop.x * WORLD_SCALE,
          this.rowHeight(i, prop.x / level.roadWidth),
          p.z,
          prop.scale,
        )
      }
      for (const coin of seg.coins)
        if (!coin.spent) {
          this.place(
            'coin',
            p.x + coin.x * WORLD_SCALE,
            this.rowHeight(i, coin.x / level.roadWidth) +
              1.65 +
              Math.sin(s.time * 4 + p.index) * 0.18,
            p.z,
            1,
            1,
            1,
            s.time * 2.5,
          )
        }
      if (seg.ramp)
        this.place(
          'ramp',
          p.x + seg.ramp.x * WORLD_SCALE,
          this.rowHeight(i, seg.ramp.x / level.roadWidth),
          p.z,
          seg.ramp.width * WORLD_SCALE,
          1,
          1,
          0,
          coursePitchAt(current.track, seg.z),
        )
      if (p.index === current.track.segments.length - 12)
        this.place('gate', p.x, p.y, p.z, width * 1.04, 1, 1)
    }
    let heading = 0
    if (this.rider) {
      const slope = coursePitchAt(current.track, s.position)
      const motion = this.rider.update(s, delta, slope)
      heading = motion.heading
      const row = courseRowAt(this.points, 0)
      const index = Math.floor(row)
      const contactY = surfaceHeight(
        level,
        this.points[index],
        this.points[index + 1],
        row - index,
        s.playerX / level.roadWidth,
        s.time,
      )
      this.rider.root.position.set(
        s.playerX * WORLD_SCALE,
        contactY +
          s.playerY * WORLD_SCALE +
          motion.lift * this.rider.root.scale.y,
        0,
      )
      this.rider.root.rotation.set(motion.pitch, heading, motion.roll, 'YXZ')
      this.rider.root.visible = !(s.hurt > 0 && Math.floor(s.time * 12) % 2)
    }
    const traffic = this.traffic.render(
      previous,
      current,
      s,
      this.points,
      clamp(alpha, 0, 1),
      delta,
    )
    if (this.reducedMotion.matches) {
      this.spray.reset()
    } else {
      this.spray.render(
        s,
        current.track,
        ground,
        heading,
        delta,
        this.height *
          this.pixelRatio *
          this.camera.projectionMatrix.elements[5] *
          0.5,
        traffic,
        this.points,
      )
    }
    const portrait = this.camera.aspect < 1
    if (this.canvas.dataset.mode === 'menu') {
      this.camera.setViewOffset(
        this.width,
        this.height,
        portrait ? 0 : -this.width * 0.12,
        portrait ? this.height * 0.17 : 0,
        this.width,
        this.height,
      )
    } else this.camera.clearViewOffset()
    const cameraPose = getChaseCameraPose({
      aspect: this.camera.aspect,
      halfWidth: width,
      playerX: s.playerX * WORLD_SCALE,
      playerY: this.rider?.root.position.y ?? s.playerY * WORLD_SCALE,
      points: this.points,
    })
    const cameraDelta = clamp(elapsed, 0, 0.1)
    if (!this.cameraReady || resetCamera) {
      this.camera.position.set(
        cameraPose.position.x,
        cameraPose.position.y,
        cameraPose.position.z,
      )
      this.cameraTarget.set(
        cameraPose.target.x,
        cameraPose.target.y,
        cameraPose.target.z,
      )
      this.cameraReady = true
    } else {
      const horizontalBlend = 1 - Math.exp(-cameraDelta * 9)
      const targetBlend = 1 - Math.exp(-cameraDelta * 8)
      this.camera.position.x = cameraPose.position.x
      this.camera.position.y = smoothCameraHeight(
        this.camera.position.y,
        cameraPose.position.y,
        cameraDelta,
        cameraPose.minimumHeight,
      )
      this.camera.position.z +=
        (cameraPose.position.z - this.camera.position.z) * horizontalBlend
      this.cameraTarget.x = cameraPose.target.x
      this.cameraTarget.y +=
        (cameraPose.target.y - this.cameraTarget.y) * targetBlend
      this.cameraTarget.z +=
        (cameraPose.target.z - this.cameraTarget.z) * targetBlend
    }
    this.cameraTime = s.time
    this.camera.lookAt(this.cameraTarget)
    if (!this.reducedMotion.matches)
      this.camera.rotateZ(clamp(s.lean * 0.035, -0.025, 0.025))
    const focusX = s.playerX * WORLD_SCALE * 0.48
    this.surface.update(
      s.time,
      s.position * WORLD_SCALE,
      s.playerX * WORLD_SCALE,
      s.playerY * WORLD_SCALE,
    )
    this.environment.update(this.camera, focusX, s.time)
    this.weather.update(
      s.time,
      s.position * WORLD_SCALE,
      focusX,
      this.pixelRatio,
    )
    this.pools.forEach((pool) => {
      pool.instanceMatrix.needsUpdate = true
      if (pool.instanceColor) pool.instanceColor.needsUpdate = true
    })
    this.gpu.render(this.scene, this.camera)
    // Active frames can share a snapshot while interpolation advances.
    this.frozenFrame =
      current.phase === 'paused' ||
      current.phase === 'finished' ||
      current.phase === 'failed'
        ? current
        : null
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.canvas.removeEventListener(
      'webglcontextrestored',
      this.onContextRestored,
    )
    this.notice.remove()
    this.pools.forEach((pool) => {
      pool.geometry.dispose()
      pool.dispose()
    })
    this.rider?.dispose()
    this.traffic.dispose()
    this.terrainGeometry.dispose()
    this.surface.dispose()
    this.noise.dispose()
    this.material.dispose()
    this.environment.dispose()
    this.weather.dispose()
    this.spray.dispose()
    this.gpu.dispose()
  }
}
