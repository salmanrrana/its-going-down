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
import { Environment } from '../rendering/environment'
import {
  detectRenderQuality,
  pixelRatioForViewport,
} from '../rendering/quality'
import { SurfaceMaterial } from '../rendering/surface-material'
import { SpraySystem } from '../rendering/spray'
import { TrafficVisuals } from '../rendering/traffic'
import { WeatherSystem } from '../rendering/weather'
import { SEGMENT_LENGTH } from './track'
export { PLAYER_HALF_WIDTH } from './constants'

const ROWS = VISIBLE_SEGMENTS + REAR_SEGMENTS
const TERRAIN_VERTICES = ROWS * (CROSS_SECTION.length - 1) * 6
const PROP_CAPACITY = 180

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
  private readonly surface = new SurfaceMaterial()
  private readonly environment = new Environment(this.quality)
  private readonly weather: WeatherSystem
  private readonly terrainGeometry = new THREE.BufferGeometry()
  private readonly heights = new Float32Array((ROWS + 1) * CROSS_SECTION.length)
  private readonly positions = new Float32Array(TERRAIN_VERTICES * 3)
  private readonly colors = new Float32Array(TERRAIN_VERTICES * 3)
  private readonly normals = new Float32Array(TERRAIN_VERTICES * 3)
  private readonly surfaceCoords = new Float32Array(TERRAIN_VERTICES * 2)
  private readonly road: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >
  private readonly pools = new Map<ModelKind, THREE.InstancedMesh>()
  private readonly points: CoursePoint[] = []
  private readonly transform = new THREE.Object3D()
  private readonly cameraTarget = new THREE.Vector3()
  private readonly color = new THREE.Color()
  private readonly colorB = new THREE.Color()
  private readonly spray = new SpraySystem(this.quality)
  private readonly traffic = new TrafficVisuals(
    this.scene,
    this.quality.tier === 'desktop',
  )
  private rider: RiderVisual | null = null
  private level: LevelDef | null = null
  private snapshot: GameSnapshot | null = null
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
      'color',
      new THREE.BufferAttribute(this.colors, 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    )
    this.terrainGeometry.setAttribute(
      'normal',
      new THREE.BufferAttribute(this.normals, 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    )
    this.terrainGeometry.setAttribute(
      'aSurfaceCoord',
      new THREE.BufferAttribute(this.surfaceCoords, 2).setUsage(
        THREE.DynamicDrawUsage,
      ),
    )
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
    this.notice.hidden = true
  }

  /** Keep the lens and framebuffer matched to the live canvas. */
  resize(): void {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (!w || !h || (w === this.width && h === this.height)) return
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
    this.scene.fog = new THREE.Fog(level.palette.fog, 105, 340)
    this.environment.configure(level)
    this.surface.configure(level)
    this.weather.configure(level)
    this.rider = createRiderVisual(level.id, level.physics.bob)
    this.scene.add(this.rider.root)
    this.spray.configure(level)
    const kinds = new Set<ModelKind>([
      ...level.scenery,
      ...level.obstacles,
      'flag',
      'coin',
      'ramp',
      'gate',
      'chalet',
      'grandstand',
      'sail',
    ])
    for (const kind of kinds) {
      const pool = new THREE.InstancedMesh(
        createProp(kind, level),
        this.material,
        PROP_CAPACITY,
      )
      pool.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      pool.frustumCulled = false
      pool.castShadow = true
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
  ): void {
    const pool = this.pools.get(kind)
    if (!pool || pool.count >= PROP_CAPACITY) return
    this.transform.position.set(x, y, z)
    this.transform.rotation.set(0, yaw, 0)
    this.transform.scale.set(sx, sy, sz)
    this.transform.updateMatrix()
    pool.setMatrixAt(pool.count++, this.transform.matrix)
  }

  /** Sample each row of vertices once, then paint its terrain and verge triangles. */
  private terrain(level: LevelDef, time: number): void {
    let offset = 0
    let surfaceCoord = 0
    const snow = level.id === 'snowboard'
    const water = level.water
    const width = level.roadWidth * WORLD_SCALE
    for (let row = 0; row <= ROWS; row++) {
      const point = this.points[row]
      for (let col = 0; col < CROSS_SECTION.length; col++) {
        this.heights[row * CROSS_SECTION.length + col] =
          point.y + surfaceOffset(level, point.index, CROSS_SECTION[col], time)
      }
    }
    for (let row = 0; row < ROWS; row++) {
      const a = this.points[row]
      const b = this.points[row + 1]
      for (let col = 0; col < CROSS_SECTION.length - 1; col++) {
        const left = CROSS_SECTION[col]
        const right = CROSS_SECTION[col + 1]
        const lane = left >= -1 && right <= 1
        const edge = !lane && left >= -1.07 && right <= 1.07
        const edgeBand = Math.floor(a.index / 5) % 2
        const blend =
          0.5 +
          Math.sin(a.index * 0.17 + col * 1.7) * 0.21 +
          Math.sin(a.index * 0.047 - col * 0.8) * 0.12
        const tintA = lane
          ? level.palette.laneA
          : edge
            ? level.palette.rumbleA
            : level.palette.groundA
        const tintB = lane
          ? level.palette.laneB
          : edge
            ? level.palette.rumbleB
            : level.palette.groundB
        this.color
          .set(tintA)
          .lerp(
            this.colorB.set(tintB),
            edge && !water ? edgeBand : clamp(blend, 0, 1),
          )
        const noise = Math.sin(a.index * 0.41 + col * 2.4) * 0.012
        this.color.multiplyScalar(lane ? 0.985 + noise : 0.94 + noise * 1.8)
        if (
          lane &&
          !snow &&
          !water &&
          left === -0.015 &&
          Math.floor(a.index / 7) % 2 === 0 &&
          level.palette.centerLine
        ) {
          this.color.set(level.palette.centerLine)
        }
        for (let vertex = 0; vertex < 6; vertex++) {
          const nextRow = vertex === 1 || vertex > 3
          const leftVertex = vertex === 0 || vertex === 1 || vertex === 4
          const point = nextRow ? b : a
          const u = leftVertex ? left : right
          this.positions[offset] = point.x + u * width
          this.positions[offset + 1] =
            this.heights[
              (row + Number(nextRow)) * CROSS_SECTION.length +
                col +
                Number(!leftVertex)
            ]
          this.positions[offset + 2] = point.z
          this.color.toArray(this.colors, offset)
          offset += 3
          this.surfaceCoords[surfaceCoord] = u * width
          this.surfaceCoords[surfaceCoord + 1] =
            point.index * SEGMENT_LENGTH * WORLD_SCALE
          surfaceCoord += 2
        }
      }
    }
    this.updateTerrainNormals()
    this.terrainGeometry.getAttribute('position').needsUpdate = true
    this.terrainGeometry.getAttribute('color').needsUpdate = true
    this.terrainGeometry.getAttribute('normal').needsUpdate = true
    this.terrainGeometry.getAttribute('aSurfaceCoord').needsUpdate = true
  }

  private updateTerrainNormals(): void {
    for (let offset = 0; offset < this.positions.length; offset += 9) {
      const ax = this.positions[offset]
      const ay = this.positions[offset + 1]
      const az = this.positions[offset + 2]
      const abx = this.positions[offset + 3] - ax
      const aby = this.positions[offset + 4] - ay
      const abz = this.positions[offset + 5] - az
      const acx = this.positions[offset + 6] - ax
      const acy = this.positions[offset + 7] - ay
      const acz = this.positions[offset + 8] - az
      let nx = aby * acz - abz * acy
      let ny = abz * acx - abx * acz
      let nz = abx * acy - aby * acx
      const length = Math.hypot(nx, ny, nz) || 1
      nx /= length
      ny /= length
      nz /= length
      for (let vertex = 0; vertex < 3; vertex++) {
        const normalOffset = offset + vertex * 3
        this.normals[normalOffset] = nx
        this.normals[normalOffset + 1] = ny
        this.normals[normalOffset + 2] = nz
      }
    }
  }

  /** Ground a prop directly on the two vertices beneath it in this row. */
  private rowHeight(row: number, cross: number): number {
    const column = courseColumnAt(cross)
    const col = Math.min(Math.floor(column), CROSS_SECTION.length - 2)
    const index = row * CROSS_SECTION.length + col
    return lerp(this.heights[index], this.heights[index + 1], column - col)
  }

  handleEffect(effect: SprayEffect): void {
    if (!this.reducedMotion.matches) this.spray.enqueue(effect)
  }

  /** The view animates on interpolated time in render; ticks only deliver events. */
  update(_dt: number): void {}

  /** Draw riders, scenery and effects from the same interpolated course position. */
  render(previous: GameSnapshot, current: GameSnapshot, alpha: number): void {
    if (this.contextLost || !this.width) return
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
    const snow = level.id === 'snowboard'
    const ground = sampleCourse(current.track, s.position, this.points)
    this.terrain(level, s.time)
    this.pools.forEach((pool) => {
      pool.count = 0
    })
    const width = level.roadWidth * WORLD_SCALE
    for (let i = REAR_SEGMENTS - 5; i < this.points.length; i++) {
      const p = this.points[i]
      const seg = current.track.segments[p.index]
      if (p.z > 8 || p.z < -255) continue
      for (const prop of seg.scenery) {
        // A fixed draw budget and distance thinning keep phones predictable.
        if (p.z < -140 && p.index % 2) continue
        const lateral =
          level.id === 'boat' && prop.kind === 'buoy'
            ? Math.sign(prop.x) * (width + prop.scale * 0.75)
            : prop.x * WORLD_SCALE
        this.place(
          prop.kind,
          p.x + lateral,
          this.rowHeight(i, lateral / width),
          p.z,
          prop.scale,
          prop.scale,
          prop.scale,
          prop.kind === 'building' ? 0 : p.index * 0.27,
        )
      }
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
      if (p.index % 90 === 30) {
        if (snow)
          this.place(
            'chalet',
            p.x - width * 1.9,
            this.rowHeight(i, -1.9),
            p.z,
            1.4,
          )
        if (level.id === 'gokart')
          this.place(
            'grandstand',
            p.x + width * 1.8,
            this.rowHeight(i, 1.8),
            p.z,
            1,
            1,
            1,
            -Math.PI / 2,
          )
        if (level.id === 'rollerblade' || level.id === 'surf')
          this.place(
            'sail',
            p.x + width * 3.5,
            this.rowHeight(i, 3.5),
            p.z,
            1.1,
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
        )
      // Paired trail markers define the safe run without pretending to be hazards.
      if (p.index % 18 === 0)
        for (const side of [-1, 1]) {
          this.place(
            'flag',
            p.x + side * width * 1.08,
            this.rowHeight(i, side * 1.08),
            p.z,
            0.48,
          )
        }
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
    this.surface.update(s.time, s.position * WORLD_SCALE)
    this.environment.update(this.camera, focusX, s.time)
    this.weather.update(
      s.time,
      s.position * WORLD_SCALE,
      focusX,
      this.pixelRatio,
    )
    this.pools.forEach((pool) => {
      pool.instanceMatrix.needsUpdate = true
    })
    this.gpu.render(this.scene, this.camera)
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
    this.material.dispose()
    this.environment.dispose()
    this.weather.dispose()
    this.spray.dispose()
    this.gpu.dispose()
  }
}
