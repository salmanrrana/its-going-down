import * as THREE from 'three'
import { clamp, makeRng } from '../core/math'
import type { LevelDef, LevelId } from '../game/types'
import type { RenderQuality } from './quality'

type Path = 'cross' | 'away' | 'overhead' | 'soar'
type Formation = 'solo' | 'vee' | 'line' | 'loose'

interface Species {
  size: number
  maxFlock: number
  beats: number
  glide: number
  tail: number
  neck: number
  sweep: number
  colors: readonly [
    breast: string,
    back: string,
    head: string,
    wing: string,
    tip: string,
  ]
  paths: readonly Path[]
}

const gull = {
  size: 3.8,
  maxFlock: 8,
  beats: 2.6,
  glide: 0.45,
  tail: 0.27,
  neck: 0.25,
  sweep: 0.26,
  colors: ['#faf6df', '#9aa9b4', '#fff8df', '#bdcbd2', '#4b515d'],
  paths: ['cross', 'cross', 'away', 'overhead', 'soar'],
} as const satisfies Species

const species = {
  snowboard: {
    size: 4,
    maxFlock: 6,
    beats: 1.8,
    glide: 0.35,
    tail: 0.42,
    neck: 0.55,
    sweep: 0.1,
    colors: ['#efede0', '#c1cacf', '#a94843', '#dfe2db', '#3f414a'],
    paths: ['cross', 'cross', 'away', 'overhead'],
  },
  skateboard: gull,
  rollerblade: gull,
  surf: gull,
  gokart: {
    size: 2.5,
    maxFlock: 9,
    beats: 5.3,
    glide: 0.25,
    tail: 0.52,
    neck: 0.18,
    sweep: 0.4,
    colors: ['#e1d8c6', '#384b64', '#714e49', '#526278', '#303b4d'],
    paths: ['cross', 'cross', 'overhead', 'away'],
  },
  boat: {
    size: 3.8,
    maxFlock: 8,
    beats: 3.4,
    glide: 0.21,
    tail: 0.7,
    neck: 0.22,
    sweep: 0.22,
    colors: ['#d85b3d', '#ba3b3e', '#eed7b5', '#f2b539', '#3977ac'],
    paths: ['cross', 'cross', 'away', 'overhead'],
  },
  car: {
    size: 4,
    maxFlock: 3,
    beats: 2.0,
    glide: 0.78,
    tail: 0.43,
    neck: 0.23,
    sweep: 0.1,
    colors: ['#c39770', '#775b4b', '#aa8161', '#a07959', '#57483f'],
    paths: ['soar', 'soar', 'soar', 'cross', 'overhead'],
  },
} as const satisfies Record<LevelId, Species>

const SLOT = 12
const TAU = Math.PI * 2
const MAX_DURATION = 29
const MAX_START_DELAY = 7.5

interface Member {
  side: number
  trail: number
  lift: number
  phase: number
  size: number
  beat: number
}

interface Flock {
  start: number
  duration: number
  path: Path
  formation: Formation
  x: number
  z: number
  heightAboveEye: number
  width: number
  travel: number
  direction: number
  phase: number
  glide: number
  members: Member[]
}

/** Pick a flight directly by index, so any simulation time can be sampled without replay. */
function planFlock(seed: number, level: LevelDef, index: number): Flock {
  const rng = makeRng(seed + Math.imul(index + 1, 0x9e3779b1))
  const bird = species[level.id]
  const start =
    index * SLOT +
    (index === 0 ? 0.35 + rng() * 2 : 0.5 + rng() * (MAX_START_DELAY - 0.5))
  const path = bird.paths[Math.floor(rng() * bird.paths.length)]
  const count = 1 + Math.floor(rng() * bird.maxFlock)
  const formation: Formation =
    count === 1
      ? 'solo'
      : (['vee', 'line', 'loose'] as const)[Math.floor(rng() * 3)]
  const spacing = bird.size * (1.05 + rng() * 0.55)
  const members = Array.from({ length: count }, (_, i) => {
    let side = (rng() - 0.5) * 8,
      trail = (rng() - 0.5) * 8
    if (formation === 'vee') {
      const row = Math.ceil(i / 2)
      side = row * spacing * (i % 2 === 0 ? -1 : 1)
      trail = row * spacing * 1.1
    } else if (formation === 'line') {
      side = (i - (count - 1) / 2) * spacing
      trail = i * 0.6
    }
    return {
      side: side + (rng() - 0.5) * 1.5,
      trail: trail + rng(),
      lift: (rng() - 0.5) * 2,
      phase: rng() * TAU,
      size: bird.size * (0.84 + rng() * 0.16),
      beat: bird.beats * (0.83 + rng() * 0.35),
    }
  })
  return {
    start,
    duration: path === 'soar' ? 19 + rng() * 10 : 10 + rng() * 11,
    path,
    formation,
    x: (rng() - 0.5) * (path === 'cross' ? 42 : 68),
    // Overhead passes need room to approach. Smaller swallows keep a shorter range.
    z:
      -(path === 'overhead' ? 92 : 52) -
      rng() * (level.id === 'gokart' ? 28 : 58),
    heightAboveEye: (path === 'overhead' ? 19 : 12) + rng() * 8,
    width: path === 'soar' ? 15 + rng() * 19 : 112 + rng() * 70,
    travel: 29 + rng() * 32,
    direction: rng() < 0.5 ? -1 : 1,
    phase: rng() * TAU,
    glide: bird.glide,
    members,
  }
}

/** Only the last four start slots can still be in flight, even on an endless attract loop. */
export function planFlocks(
  seed: number,
  level: LevelDef,
  time: number,
): Flock[] {
  const slot = Math.floor(Math.max(0, time) / SLOT)
  const earliest = Math.max(
    0,
    slot - Math.floor((MAX_DURATION + MAX_START_DELAY) / SLOT),
  )
  return Array.from({ length: slot - earliest + 1 }, (_, i) =>
    planFlock(seed, level, earliest + i),
  )
}

/** The renderer reuses the leader and instance poses on every frame. */
export class BirdBuffer {
  readonly leader = { x: 0, y: 0, z: 0, yaw: 0, bank: 0 }
  readonly birds

  constructor(capacity: number) {
    this.birds = Array.from({ length: capacity }, () => ({
      ...this.leader,
      flap: 0,
      size: 0,
    }))
  }
}

/** Sample both position and tangent so the whole formation turns with its leader. */
function flightPath(f: Flock, u: number, out: BirdBuffer['leader']) {
  const a = f.phase + u * TAU
  let x = f.x,
    z = f.z,
    dx = 0,
    dz = 0,
    bank = 0
  switch (f.path) {
    case 'cross':
      x += f.direction * (u - 0.5) * f.width
      z += (u - 0.5) * f.travel + 6 * Math.sin(a)
      dx = f.direction * f.width
      dz = f.travel + 6 * TAU * Math.cos(a)
      bank = (0.14 + 0.18 * Math.sin(a)) * f.direction
      break
    case 'away':
    case 'overhead': {
      const away = f.path === 'away'
      // An overhead pass bends toward the viewer, spending most of its flight in front.
      const drift = away ? f.direction * f.travel : -f.x
      x += f.direction * Math.sin(a * 0.62) * 16 + u * drift
      dx = f.direction * Math.cos(a * 0.62) * 16 * TAU * 0.62 + drift
      z = away ? -36 + u * f.z : f.z + u * u * (40 - f.z)
      dz = away ? f.z : 2 * u * (40 - f.z)
      bank = 0.15 * Math.sin(a * 0.62) * f.direction
      break
    }
    case 'soar': {
      const angle = f.phase + u * TAU * 1.12 * f.direction
      const omega = TAU * 1.12 * f.direction
      x += Math.cos(angle) * f.width
      z += Math.sin(angle) * f.width * 0.64 + u * f.travel * 0.45
      dx = -Math.sin(angle) * f.width * omega
      dz = Math.cos(angle) * f.width * 0.64 * omega + f.travel * 0.45
      bank = 0.24 * f.direction
      break
    }
  }
  out.x = x
  out.y = f.heightAboveEye + 2.3 * Math.sin(a)
  out.z = z
  out.yaw = Math.atan2(dx, dz)
  out.bank = bank
}

/** Write the active poses in the rebased world and return how many instances to draw. */
export function sampleFlocks(
  flocks: readonly Flock[],
  time: number,
  eyeHeight: number,
  smoothedEyeHeight: number,
  reducedMotion: boolean,
  out: BirdBuffer,
): number {
  let count = 0
  const { leader, birds } = out
  const budget = reducedMotion ? Math.floor(birds.length / 2) : birds.length
  for (let index = 0; index < flocks.length && count < budget; index++) {
    const f = flocks[index]
    const age = time - f.start,
      u = age / f.duration
    if (u < 0 || u >= 1) continue
    flightPath(f, u, leader)
    const sine = Math.sin(leader.yaw),
      cosine = Math.cos(leader.yaw)
    // Short fades at the ends keep distant birds from popping into an empty sky.
    const fade = clamp(Math.min(age, f.duration - age) / 1.15, 0, 1)
    const n = reducedMotion
      ? Math.floor(f.members.length / 2)
      : f.members.length
    for (let i = 0; i < n && count < budget; i++) {
      const m = f.members[i]
      const cycle = age * 0.86 + m.phase
      const flapping = clamp((Math.sin(cycle) - (2 * f.glide - 1)) * 4, 0, 1)
      const flap =
        0.08 + 0.83 * flapping * Math.sin(age * TAU * m.beat + m.phase)
      const side = m.side + 0.44 * Math.sin(age * 0.85 + m.phase)
      const pose = birds[count++]
      pose.x = leader.x + cosine * side - sine * m.trail
      // Even a dipped wing clears the live eye when the camera rises faster than the flock.
      pose.y = Math.max(
        eyeHeight + 3 + m.size * 0.5,
        smoothedEyeHeight + leader.y + m.lift + 0.38 * Math.sin(cycle),
      )
      pose.z = leader.z - sine * side - cosine * m.trail
      pose.yaw = leader.yaw
      pose.bank = leader.bank + 0.085 * Math.sin(cycle)
      pose.flap = flap
      pose.size = m.size * fade
    }
  }
  return count
}

type Vertex = [number, number, number]

/** Birds face +Z. Only the flagged wing vertices rotate around their root in the shader. */
function birdGeometry(style: Species, id: LevelId) {
  const positions: number[] = [],
    colors: number[] = [],
    wings: number[] = []
  const [breast, back, head, wing, tip] = style.colors
  function face(tint: string, a: Vertex, b: Vertex, c: Vertex, hinge = 0) {
    const paint = new THREE.Color(tint)
    positions.push(...a, ...b, ...c)
    for (let i = 0; i < 3; i++) {
      colors.push(paint.r, paint.g, paint.b)
      wings.push(hinge)
    }
  }
  const nose: Vertex = [0, 0.04, style.neck],
    tail: Vertex = [0, 0, -0.22],
    top: Vertex = [0, 0.1, 0.03],
    belly: Vertex = [0, -0.1, 0.04]
  for (const s of [-1, 1]) {
    const shoulder: Vertex = [s * 0.08, 0, 0.06]
    face(back, tail, shoulder, top)
    face(head, top, shoulder, nose)
    face(breast, nose, shoulder, belly)
    face(breast, belly, shoulder, tail)
    face(
      tip,
      shoulder,
      [s * 0.11, 0.01, -style.tail],
      [0, 0.025, -style.tail * (id === 'gokart' ? 0.47 : 0.87)],
    )
    const root: Vertex = [s * 0.06, 0, 0.11],
      aft: Vertex = [s * 0.06, 0, -0.16],
      elbow: Vertex = [s * 0.29, 0.095, 0.12],
      wrist: Vertex = [s * 0.34, 0.055, -0.13],
      end: Vertex = [s * 0.5, 0.012, -style.sweep]
    face(wing, root, elbow, aft, s)
    face(wing, aft, elbow, wrist, s)
    face(tip, elbow, end, wrist, s)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  g.setAttribute('wingSide', new THREE.Float32BufferAttribute(wings, 1))
  return g
}

/** One instanced draw carries each bird's body, wings, and individual flap angle. */
export class Birds {
  readonly root = new THREE.Group()
  private readonly motion = window.matchMedia(
    '(prefers-reduced-motion: reduce)',
  )
  private readonly material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  })
  private readonly transform = new THREE.Object3D()
  private readonly angles: THREE.InstancedBufferAttribute
  private readonly buffer: BirdBuffer
  private mesh?: THREE.InstancedMesh
  private level?: LevelDef
  private seed = 0
  private slot = -1
  private flocks: Flock[] = []
  private previousTime = 0
  private smoothedEyeHeight = 0

  constructor(private readonly quality: RenderQuality) {
    this.buffer = new BirdBuffer(quality.maxBirds)
    this.angles = new THREE.InstancedBufferAttribute(
      new Float32Array(quality.maxBirds),
      1,
    ).setUsage(THREE.DynamicDrawUsage)
    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute float wingSide;\nattribute float flapAngle;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        if (wingSide != 0.0) {
          float reach = abs(position.x) - 0.06;
          float bend = flapAngle - 0.32 * smoothstep(0.18, 0.44, reach);
          transformed.x = wingSide * (0.06 + reach * cos(bend));
          transformed.y += reach * sin(bend);
        }`,
        )
    }
  }

  configure(level: LevelDef) {
    this.clearMesh()
    this.level = level
    this.slot = -1
    const geometry = birdGeometry(species[level.id], level.id)
    geometry.setAttribute('flapAngle', this.angles)
    this.mesh = new THREE.InstancedMesh(
      geometry,
      this.material,
      this.quality.maxBirds,
    )
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    this.root.add(this.mesh)
  }

  startRun(seed: number) {
    this.seed = seed
    this.slot = -1
    if (this.mesh) this.mesh.count = 0
  }

  update(elapsed: number, focusX: number, eyeHeight: number) {
    if (!this.level || !this.mesh) return
    this.smoothedEyeHeight =
      this.slot < 0
        ? eyeHeight
        : THREE.MathUtils.damp(
            this.smoothedEyeHeight,
            eyeHeight,
            1.4,
            Math.max(0, elapsed - this.previousTime),
          )
    this.previousTime = elapsed
    const slot = Math.floor(elapsed / SLOT)
    if (slot !== this.slot) {
      this.slot = slot
      this.flocks = planFlocks(this.seed, this.level, elapsed)
    }
    const count = sampleFlocks(
      this.flocks,
      elapsed,
      eyeHeight,
      this.smoothedEyeHeight,
      this.motion.matches,
      this.buffer,
    )
    for (let i = 0; i < count; i++) {
      const p = this.buffer.birds[i]
      this.transform.position.set(p.x - focusX * 0.28, p.y, p.z)
      this.transform.rotation.set(0, p.yaw, p.bank, 'YXZ')
      this.transform.scale.setScalar(p.size)
      this.transform.updateMatrix()
      this.mesh.setMatrixAt(i, this.transform.matrix)
      this.angles.setX(i, p.flap)
    }
    this.mesh.count = count
    if (count) {
      this.mesh.instanceMatrix.needsUpdate = true
      this.angles.needsUpdate = true
    }
  }

  private clearMesh() {
    if (!this.mesh) return
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.dispose()
    this.mesh = undefined
  }

  dispose() {
    this.clearMesh()
    this.material.dispose()
    this.root.removeFromParent()
  }
}
