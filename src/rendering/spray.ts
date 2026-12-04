import * as THREE from 'three'
import { clamp, lerp } from '../core/math'
import type { SprayEffect } from '../game/contracts'
import type { RenderState } from '../game/render-state'
import { SEGMENT_LENGTH, type Track } from '../game/track'
import type { LevelDef, LevelId } from '../game/types'
import {
  courseHeightAt,
  courseRowAt,
  surfaceOffset,
  travelHeading,
  WORLD_SCALE,
  type CoursePoint,
} from './course'
import type { RenderQuality } from './quality'
import { TRAFFIC_RIG_SCALE, type TrafficSpraySource } from './traffic'

const enum Particle {
  Powder,
  Crystal,
  Droplet,
  Foam,
  Dust,
  Gravel,
  Smoke,
  Grass,
  Grit,
}

interface ParticleStyle {
  color: string
  life: number
  size: number
  growth: number
  opacity: number
  softness: number
  /** Negative aspect skews a foam sprite along the projected wake. */
  aspect: number
  shade: number
  gravity: number
  drag: number
  kick: number
  spread: number
  carry: number
}

const STYLES: readonly ParticleStyle[] = [
  // Powder and ice crystals.
  {
    color: '#c8dff4',
    life: 0.67,
    size: 1.66,
    growth: 1.78,
    opacity: 0.79,
    softness: 0.77,
    aspect: 0.79,
    shade: 0.9,
    gravity: 4.5,
    drag: 5.8,
    kick: 9.5,
    spread: 14.4,
    carry: 0.46,
  },
  {
    color: '#aecde1',
    life: 0.38,
    size: 0.38,
    growth: 0.66,
    opacity: 0.72,
    softness: 0.47,
    aspect: 0.84,
    shade: 0.34,
    gravity: 19,
    drag: 2.2,
    kick: 7.5,
    spread: 17,
    carry: 0.46,
  },
  // Water droplets and surface foam.
  {
    color: '#c5ebf3',
    life: 0.48,
    size: 0.76,
    growth: 0.86,
    opacity: 0.83,
    softness: 0.58,
    aspect: 0.87,
    shade: 0.04,
    gravity: 24,
    drag: 1.65,
    kick: 13.1,
    spread: 15,
    carry: 0.75,
  },
  {
    color: '#f6ffff',
    life: 1.32,
    size: 2.55,
    growth: 2.1,
    opacity: 0.73,
    softness: 0.62,
    aspect: -0.35,
    shade: 0,
    gravity: 0,
    drag: 3.0,
    kick: 0,
    spread: 11.0,
    carry: 0.095,
  },
  // Dust, pebbles, smoke, verge debris, and asphalt grit.
  {
    color: '#ebcca4',
    life: 1.12,
    size: 1.85,
    growth: 2.15,
    opacity: 0.64,
    softness: 0.88,
    aspect: 0.76,
    shade: 0.09,
    gravity: 1.8,
    drag: 5.8,
    kick: 5.35,
    spread: 7.1,
    carry: 0.48,
  },
  {
    color: '#ac7551',
    life: 0.43,
    size: 0.19,
    growth: 0.81,
    opacity: 0.76,
    softness: 0.35,
    aspect: 0.7,
    shade: 0.12,
    gravity: 30,
    drag: 1.65,
    kick: 5.8,
    spread: 10.3,
    carry: 0.27,
  },
  {
    color: '#cac9c4',
    life: 0.8,
    size: 1.66,
    growth: 2.1,
    opacity: 0.65,
    softness: 0.82,
    aspect: 0.77,
    shade: 0.1,
    gravity: 0.7,
    drag: 6,
    kick: 4.2,
    spread: 6.8,
    carry: 0.51,
  },
  {
    color: '#a89966',
    life: 0.45,
    size: 0.21,
    growth: 0.72,
    opacity: 0.68,
    softness: 0.45,
    aspect: 0.6,
    shade: 0.14,
    gravity: 19,
    drag: 2.7,
    kick: 5.4,
    spread: 7.1,
    carry: 0.23,
  },
  {
    color: '#aba49b',
    life: 0.39,
    size: 0.33,
    growth: 1.28,
    opacity: 0.47,
    softness: 0.76,
    aspect: 0.78,
    shade: 0.18,
    gravity: 13,
    drag: 4.1,
    kick: 3.6,
    spread: 6.3,
    carry: 0.18,
  },
]
const COLORS = STYLES.map(({ color }) => new THREE.Color(color))

interface Stream {
  particle: Particle
  /** Contact offsets in rider coordinates. Positive z points uphill. */
  side: number
  tail: number
  paired?: boolean
  throwback?: boolean
  size?: number
  /** Emission rates per second at full speed, carve or verge contact. */
  cruise: number
  carve: number
  verge: number
}

interface SprayProfile {
  streams: readonly Stream[]
  burst: readonly [Particle, Particle]
  contact: number
  verge: Particle
  burstDensity?: number
}

const PROFILES: Record<LevelId, SprayProfile> = {
  snowboard: {
    streams: [
      {
        particle: Particle.Powder,
        side: 0.62,
        tail: 0.75,
        cruise: 4,
        carve: 275,
        verge: 111,
      },
      {
        particle: Particle.Crystal,
        side: 0.51,
        tail: 1.35,
        cruise: 6,
        carve: 176,
        verge: 59,
      },
      {
        particle: Particle.Powder,
        side: 0.26,
        tail: 1.93,
        throwback: true,
        size: 0.75,
        cruise: 0,
        carve: 121,
        verge: 25,
      },
    ],
    burst: [Particle.Powder, Particle.Crystal],
    contact: 1.25,
    verge: Particle.Powder,
    burstDensity: 3,
  },
  boat: {
    streams: [
      {
        particle: Particle.Droplet,
        side: 1.28,
        tail: -1.05,
        paired: true,
        cruise: 220,
        carve: 82,
        verge: 39,
      },
      {
        particle: Particle.Droplet,
        side: 0.4,
        tail: 2.14,
        paired: true,
        throwback: true,
        size: 1.15,
        cruise: 176,
        carve: 61,
        verge: 0,
      },
      {
        particle: Particle.Foam,
        side: 0.96,
        tail: 1.88,
        paired: true,
        cruise: 251,
        carve: 28,
        verge: 9,
      },
    ],
    burst: [Particle.Droplet, Particle.Foam],
    contact: 1.6,
    verge: Particle.Droplet,
  },
  surf: {
    streams: [
      {
        particle: Particle.Droplet,
        side: 0.6,
        tail: 1.63,
        cruise: 34,
        carve: 275,
        verge: 48,
      },
      {
        particle: Particle.Foam,
        side: 0.31,
        tail: 2.29,
        paired: true,
        size: 0.58,
        cruise: 117,
        carve: 46,
        verge: 6,
      },
    ],
    burst: [Particle.Droplet, Particle.Foam],
    contact: 1.3,
    verge: Particle.Droplet,
  },
  car: {
    streams: [
      {
        particle: Particle.Dust,
        side: 1.37,
        tail: 1.52,
        paired: true,
        cruise: 56,
        carve: 178,
        verge: 65,
      },
      {
        particle: Particle.Gravel,
        side: 1.43,
        tail: 1.54,
        cruise: 1,
        carve: 32,
        verge: 38,
      },
    ],
    burst: [Particle.Dust, Particle.Gravel],
    contact: 1.5,
    verge: Particle.Gravel,
  },
  gokart: {
    streams: [
      {
        particle: Particle.Smoke,
        side: 1.43,
        tail: 0.98,
        paired: true,
        cruise: 0,
        carve: 288,
        verge: 0,
      },
      {
        particle: Particle.Grass,
        side: 1.47,
        tail: 0.98,
        cruise: 0,
        carve: 0,
        verge: 52,
      },
    ],
    burst: [Particle.Smoke, Particle.Grit],
    contact: 1.1,
    verge: Particle.Grass,
  },
  skateboard: {
    streams: [
      {
        particle: Particle.Grit,
        side: 0.48,
        tail: 1,
        cruise: 0,
        carve: 22,
        verge: 27,
      },
    ],
    burst: [Particle.Grit, Particle.Grit],
    contact: 0.9,
    verge: Particle.Grass,
  },
  rollerblade: {
    streams: [
      {
        particle: Particle.Grit,
        side: 0.51,
        tail: 0.28,
        cruise: 0,
        carve: 18,
        verge: 24,
      },
    ],
    burst: [Particle.Grit, Particle.Grit],
    contact: 0.55,
    verge: Particle.Grass,
  },
}

interface ParticleBirth {
  x: number
  z: number
  heading: number
  offsetX: number
  offsetZ: number
  lateral: number
  speed: number
  power: number
  angle: number
  age: number
  time: number
  size: number
}

const STREAM_COUNT = Math.max(
  ...Object.values(PROFILES).map(({ streams }) => streams.length),
)
const MAX_QUEUED_BURSTS = 48
const PENDING_TIME_EPSILON = 1e-7

const vertexShader = /* glsl */ `
  uniform float projectionPixels;
  uniform float maxPointSize;
  attribute vec3 particleColor;
  attribute vec4 appearance;
  attribute vec2 particleDetails;
  varying vec3 vColor;
  varying vec4 vAppearance;
  varying vec2 vWakeAxis;
  #include <fog_pars_vertex>

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float depth = -mvPosition.z;
    gl_PointSize = clamp(appearance.x * projectionPixels / max(depth, 1.0), 1.0, maxPointSize);
    vColor = particleColor;
    // Plumes thin out below the camera and away from the visible contact zone.
    vAppearance = vec4(appearance.y * smoothstep(8.0, 18.0, depth), appearance.zw, particleDetails.x);
    vWakeAxis = vec2(0.0, 1.0);
    if (appearance.w < 0.0) {
      // Align each foam streak with its projected direction along the water.
      vec4 tangent = projectionMatrix * modelViewMatrix * vec4(particleDetails.y, 0.0, 1.0, 0.0);
      vec2 axis = tangent.xy - gl_Position.xy * (tangent.w / max(gl_Position.w, 1.0));
      axis.x *= projectionMatrix[1][1] / projectionMatrix[0][0];
      vWakeAxis = normalize(vec2(axis.x, -axis.y) + vec2(0.0, 0.0001));
      // Lift only the depth of the billboard so the water does not cut it in half.
      vec4 lifted = projectionMatrix * (mvPosition + vec4(0.0, 0.0, min(1.35, appearance.x * 0.5), 0.0));
      gl_Position.z = lifted.z * gl_Position.w / max(lifted.w, 1.0);
    }
    #include <fog_vertex>
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying vec4 vAppearance;
  varying vec2 vWakeAxis;
  #include <fog_pars_fragment>

  void main() {
    vec2 point = gl_PointCoord * 2.0 - 1.0;
    if (vAppearance.z < 0.0) {
      point = vec2(dot(point, vec2(vWakeAxis.y, -vWakeAxis.x)) / -vAppearance.z, dot(point, vWakeAxis));
    } else {
      point.y /= vAppearance.z;
    }
    float radius = length(point);
    if (radius >= 1.0) discard;
    float alpha = (1.0 - smoothstep(1.0 - vAppearance.y, 1.0, radius)) * vAppearance.x;
    // A cool, shaded underside gives white powder contrast on a white slope.
    float shade = vAppearance.w * smoothstep(-0.7, 0.55, point.y);
    vec3 shaded = mix(vColor, vColor * vec3(0.20, 0.31, 0.43), shade);
    gl_FragColor = vec4(shaded, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/** Dense, fixed-size particle pool with one draw call and a clock tied to the rendered run. */
export class SpraySystem {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  private readonly x: Float32Array
  private readonly y: Float32Array
  private readonly z: Float32Array
  private readonly vx: Float32Array
  private readonly vy: Float32Array
  private readonly vz: Float32Array
  private readonly age: Float32Array
  private readonly life: Float32Array
  private readonly size: Float32Array
  private readonly tone: Float32Array
  private readonly wakeDirection: Float32Array
  private readonly type: Uint8Array
  private readonly fields: readonly (Float32Array | Uint8Array)[]
  private readonly sprites: THREE.InterleavedBuffer
  private readonly positions: THREE.InterleavedBufferAttribute
  private readonly colors: THREE.InterleavedBufferAttribute
  private readonly appearance: THREE.InterleavedBufferAttribute
  private readonly details: THREE.InterleavedBufferAttribute
  private readonly uploadRange = { start: 0, count: 0 }
  private readonly fractions = new Float64Array(STREAM_COUNT)
  private readonly decay = new Float64Array(STYLES.length)
  private readonly travel = new Float64Array(STYLES.length)
  private readonly pending: SprayEffect[] = []
  private readonly amount: number
  private readonly primaryTint = new THREE.Color()
  private readonly pairSides = new Int8Array(STREAM_COUNT)
  private readonly birth: ParticleBirth = {
    x: 0,
    z: 0,
    heading: 0,
    offsetX: 0,
    offsetZ: 0,
    lateral: 0,
    speed: 0,
    power: 0,
    angle: 0,
    age: 0,
    time: 0,
    size: 1,
  }
  private count = 0
  private lastVerge = -Infinity
  private previous: RenderState | null = null
  private previousHeading = 0
  private level: LevelDef | null = null

  constructor(
    private readonly quality: Pick<RenderQuality, 'tier' | 'sprayParticles'>,
    private readonly random = Math.random,
  ) {
    const capacity = quality.sprayParticles
    this.x = new Float32Array(capacity)
    this.y = new Float32Array(capacity)
    this.z = new Float32Array(capacity)
    this.vx = new Float32Array(capacity)
    this.vy = new Float32Array(capacity)
    this.vz = new Float32Array(capacity)
    this.age = new Float32Array(capacity)
    this.life = new Float32Array(capacity)
    this.size = new Float32Array(capacity)
    this.tone = new Float32Array(capacity)
    this.wakeDirection = new Float32Array(capacity)
    this.type = new Uint8Array(capacity)
    this.fields = [
      this.x,
      this.y,
      this.z,
      this.vx,
      this.vy,
      this.vz,
      this.age,
      this.life,
      this.size,
      this.tone,
      this.wakeDirection,
      this.type,
    ]
    this.sprites = new THREE.InterleavedBuffer(
      new Float32Array(capacity * 12),
      12,
    )
    this.sprites.setUsage(THREE.DynamicDrawUsage)
    this.positions = new THREE.InterleavedBufferAttribute(this.sprites, 3, 0)
    this.colors = new THREE.InterleavedBufferAttribute(this.sprites, 3, 3)
    this.appearance = new THREE.InterleavedBufferAttribute(this.sprites, 4, 6)
    this.details = new THREE.InterleavedBufferAttribute(this.sprites, 2, 10)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', this.positions)
    geometry.setAttribute('particleColor', this.colors)
    geometry.setAttribute('appearance', this.appearance)
    geometry.setAttribute('particleDetails', this.details)
    geometry.setDrawRange(0, 0)
    const mobile = quality.tier === 'mobile'
    this.amount = mobile ? 0.57 : 1
    const material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          projectionPixels: { value: 1 },
          maxPointSize: { value: mobile ? 48 : 64 },
        },
      ]),
      vertexShader,
      fragmentShader,
      fog: true,
      transparent: true,
      depthWrite: false,
    })
    this.points = new THREE.Points(geometry, material)
    this.points.frustumCulled = false
    this.points.visible = false
  }

  /** Switch surface profiles when the selected ride changes. */
  configure(level: LevelDef): void {
    this.level = level
    this.primaryTint.set(level.palette.spray)
    this.reset()
  }

  /** Forget previous emissions when a run restarts or reduced motion is enabled. */
  reset(): void {
    this.count = 0
    this.pending.length = 0
    this.fractions.fill(0)
    this.pairSides.fill(1)
    this.lastVerge = -Infinity
    this.previous = null
    this.points.visible = false
    this.points.geometry.setDrawRange(0, 0)
  }

  /** Buffer tick-aligned contacts until their time reaches the interpolated rider. */
  enqueue(effect: SprayEffect): void {
    if (
      effect.kind === 'carve' ||
      (effect.kind === 'verge' &&
        (effect.playerY > 0.5 || effect.time - this.lastVerge < 0.18))
    )
      return
    if (this.pending.length === MAX_QUEUED_BURSTS) this.pending.shift()
    if (effect.kind === 'verge') this.lastVerge = effect.time
    this.pending.push(effect)
  }

  /** Sample the same longitudinal ground as the renderer, with bank and water offsets. */
  private surfaceY(
    track: Track,
    level: LevelDef,
    x: number,
    z: number,
    time: number,
  ): number {
    const position = z / WORLD_SCALE
    const cross = x / (level.roadWidth * WORLD_SCALE)
    return (
      courseHeightAt(track, position) * WORLD_SCALE +
      surfaceOffset(level, position / SEGMENT_LENGTH, cross, time)
    )
  }

  /** Integrate a constant gravitational acceleration with exponential drag exactly. */
  private advance(
    i: number,
    dt: number,
    decay: number,
    travel: number,
    track: Track,
    level: LevelDef,
    time: number,
  ): void {
    const particle = this.type[i]
    const style = STYLES[particle]
    const terminal = style.gravity / style.drag
    this.age[i] += dt
    this.x[i] += this.vx[i] * travel
    this.z[i] += this.vz[i] * travel
    this.y[i] += (this.vy[i] + terminal) * travel - terminal * dt
    this.vx[i] *= decay
    this.vz[i] *= decay
    this.vy[i] = (this.vy[i] + terminal) * decay - terminal
    const surface = this.surfaceY(track, level, this.x[i], this.z[i], time)
    const floor =
      surface + (particle === Particle.Foam ? 0.16 : this.size[i] * 0.23 + 0.04)
    if (this.y[i] < floor || particle === Particle.Foam) {
      this.y[i] = floor
      this.vy[i] = Math.max(0, this.vy[i])
    } else if (this.y[i] > surface + 2.35) {
      this.y[i] = surface + 2.35
      this.vy[i] = Math.min(0, this.vy[i])
    }
  }

  /** Seed a new particle at its contact point, then advance the fraction of frame it missed. */
  private spawn(
    type: Particle,
    track: Track,
    level: LevelDef,
    birth: ParticleBirth,
  ): void {
    if (this.count === this.quality.sprayParticles) return
    const i = this.count++
    const style = STYLES[type]
    const sine = Math.sin(birth.heading)
    const cosine = Math.cos(birth.heading)
    const foam = type === Particle.Foam
    const spread =
      style.spread * birth.power * (0.63 + this.random() * (foam ? 0.29 : 0.74))
    const kick = style.kick * birth.power * (0.42 + this.random() * 0.68)
    // World z increases down-course here; the Three.js camera sees that axis reversed.
    this.x[i] = birth.x + birth.offsetX * cosine + birth.offsetZ * sine
    this.z[i] = birth.z + birth.offsetX * sine - birth.offsetZ * cosine
    this.age[i] = 0
    this.life[i] =
      style.life *
      (foam ? 0.86 + this.random() * 0.28 : 0.76 + this.random() * 0.43)
    this.size[i] =
      style.size *
      birth.size *
      (foam ? 0.76 + this.random() * 0.51 : 0.53 + this.random() * 0.96)
    this.tone[i] = 0.77 + this.random() * 0.23
    this.type[i] = type
    this.wakeDirection[i] = foam ? sine + Math.cos(birth.angle) * 0.18 : 0
    this.vx[i] =
      birth.lateral * (foam ? 0.045 : 0.26) +
      Math.cos(birth.angle) * spread +
      sine * spread * 0.28
    this.vy[i] = kick
    this.vz[i] =
      birth.speed * style.carry * (0.68 + this.random() * 0.42) +
      Math.sin(birth.angle) * spread
    this.y[i] =
      this.surfaceY(
        track,
        level,
        this.x[i],
        this.z[i],
        birth.time - birth.age,
      ) + (foam ? 0.16 : this.size[i] * 0.23 + 0.045)
    if (birth.age > 0) {
      const decay = Math.exp(-style.drag * birth.age)
      this.advance(
        i,
        birth.age,
        decay,
        -Math.expm1(-style.drag * birth.age) / style.drag,
        track,
        level,
        birth.time,
      )
    }
  }

  /** Emit from the swept contact path rather than stacking every birth at the same frame position. */
  private emitStreams(
    s: RenderState,
    heading: number,
    dt: number,
    track: Track,
    level: LevelDef,
    profile: SprayProfile,
  ): void {
    if (!this.previous || dt <= 0 || s.airborne) return
    const previous = this.previous
    const birth = this.birth
    const speed = clamp(s.speed01, 0, 1.08)
    const turn = clamp(
      Math.max(Math.abs(s.carve), Math.abs(s.steer) * 0.68) +
        Math.abs(s.lateralVelocity) / 20000,
      0,
      1,
    )
    const offSurface =
      Math.abs(s.playerX) >
      track.segments[Math.floor(s.position / SEGMENT_LENGTH)].width
    const outside = Math.sign(
      -(Math.abs(s.carve) > 0.12 ? s.carve : s.steer || s.lateralVelocity),
    )
    for (let channel = 0; channel < profile.streams.length; channel++) {
      const stream = profile.streams[channel]
      const foam = stream.particle === Particle.Foam
      const powder = stream.particle === Particle.Powder
      const rate =
        speed *
        (stream.cruise * speed +
          stream.carve * turn ** 1.55 +
          stream.verge * Number(offSurface)) *
        this.amount
      if (rate <= 0) continue
      const carried = this.fractions[channel]
      const accrued = carried + rate * dt
      const count = Math.floor(accrued + 1e-9)
      this.fractions[channel] = Math.max(0, accrued - count)
      birth.time = s.time
      birth.size = stream.size ?? 1
      birth.power =
        0.43 +
        speed * (stream.throwback ? 0.53 : 0.29) +
        turn * 0.26 +
        Number(offSurface) * 0.11
      for (
        let i = 0;
        i < count && this.count < this.quality.sprayParticles;
        i++
      ) {
        const along = clamp((i + 1 - carried) / (rate * dt), 0, 1)
        const side = stream.paired
          ? this.pairSides[channel]
          : outside || (this.random() < 0.5 ? -1 : 1)
        if (stream.paired) this.pairSides[channel] = -side
        const scatter = this.random() - 0.5
        const sideAngle = side < 0 ? Math.PI : 0
        birth.angle = stream.throwback
          ? -Math.PI / 2 + side * 0.22 + scatter * 0.9
          : sideAngle +
            side * (foam ? -0.22 + scatter * 0.26 : -0.27 + scatter * 1.65)
        birth.x = lerp(previous.playerX, s.playerX, along) * WORLD_SCALE
        birth.z = lerp(previous.position, s.position, along) * WORLD_SCALE
        birth.heading = lerp(this.previousHeading, heading, along)
        // Keep the wake's two contact bands narrow, and break up the other streams.
        birth.offsetX =
          stream.side * side + (this.random() - 0.5) * (foam ? 0.35 : 0.95)
        birth.offsetZ =
          stream.tail + (this.random() - 0.5) * (powder ? 2.1 : 1.25)
        birth.lateral =
          lerp(previous.lateralVelocity, s.lateralVelocity, along) * WORLD_SCALE
        birth.speed = lerp(previous.speed, s.speed, along) * WORLD_SCALE
        birth.age = (1 - along) * dt
        this.spawn(stream.particle, track, level, birth)
      }
    }
  }

  /** Start a radial landing or crash burst, or a smaller splash at the verge. */
  private emitBurst(
    event: SprayEffect,
    time: number,
    dt: number,
    track: Track,
    level: LevelDef,
    profile: SprayProfile,
  ): void {
    const verge = event.kind === 'verge'
    const birth = this.birth
    birth.heading = travelHeading(
      event.speed,
      event.lateralVelocity,
      event.steer,
    )
    const density = profile.burstDensity ?? 1.35
    const count = Math.round(
      event.count * this.amount * (verge ? density * 0.46 : density),
    )
    const start = this.random() * Math.PI * 2
    birth.x = event.playerX * WORLD_SCALE
    birth.z = event.position * WORLD_SCALE
    birth.lateral = event.lateralVelocity * WORLD_SCALE
    birth.speed = event.speed * WORLD_SCALE
    birth.power = clamp(event.force, 0.5, 1.45)
    birth.age = clamp(time - event.time, 0, dt)
    birth.time = time
    birth.size = 1
    for (
      let i = 0;
      i < count && this.count < this.quality.sprayParticles;
      i++
    ) {
      const angle = start + (i + this.random()) * ((Math.PI * 2) / count)
      const type = verge ? profile.verge : profile.burst[i % 3 === 2 ? 1 : 0]
      birth.angle = angle
      birth.offsetX = Math.cos(angle) * profile.contact
      birth.offsetZ = -Math.sin(angle) * profile.contact
      this.spawn(type, track, level, birth)
    }
  }

  /** Add a light trail for nearby traffic after player births, using the same particle pool. */
  private emitTraffic(
    sources: readonly TrafficSpraySource[],
    player: RenderState,
    dt: number,
    track: Track,
    level: LevelDef,
    profile: SprayProfile,
  ): void {
    if (dt <= 0 || this.quality.tier === 'mobile') return
    const birth = this.birth
    for (const { id, state } of sources) {
      const distance = state.position - player.position
      if (distance > 14000 || distance < -2600 || state.speed01 < 0.22) continue
      if (!level.water && Math.abs(state.carve) < 0.12) continue
      const rate = level.water ? 18 : 12
      const clock = state.time * rate + id * 0.618
      const first = Math.floor(clock - dt * rate) + 1
      for (let tick = first; tick <= Math.floor(clock); tick++) {
        if (this.count >= this.quality.sprayParticles * 0.72) return
        const side = tick % 2 ? 1 : -1
        const stream =
          profile.streams[
            level.water && tick % 3 === 0 ? profile.streams.length - 1 : 0
          ]
        birth.age = (clock - tick) / rate
        birth.time = state.time
        birth.x =
          (state.playerX - state.lateralVelocity * birth.age) * WORLD_SCALE
        birth.z = (state.position - state.speed * birth.age) * WORLD_SCALE
        birth.heading = travelHeading(
          state.speed,
          state.lateralVelocity,
          state.steer,
        )
        birth.offsetX = stream.side * side * TRAFFIC_RIG_SCALE
        birth.offsetZ = stream.tail * TRAFFIC_RIG_SCALE
        birth.lateral = state.lateralVelocity * WORLD_SCALE
        birth.speed = state.speed * WORLD_SCALE
        birth.power = 0.48
        birth.angle = side > 0 ? -0.2 : Math.PI + 0.2
        birth.size = 0.8
        this.spawn(stream.particle, track, level, birth)
      }
    }
  }

  /** Advance real particle positions, then rebase the visible buffers around the player. */
  render(
    s: RenderState,
    track: Track,
    ground: number,
    heading: number,
    dt: number,
    projectionPixels: number,
    traffic: readonly TrafficSpraySource[] = [],
    course?: readonly CoursePoint[],
  ): void {
    const level = this.level
    if (!level) return
    this.points.material.uniforms.projectionPixels.value = projectionPixels
    if (
      dt <= 0 &&
      this.previous?.time === s.time &&
      this.previous.position === s.position &&
      (!this.pending[0] || this.pending[0].time > s.time + PENDING_TIME_EPSILON)
    )
      return
    const profile = PROFILES[level.id]
    const primary = profile.streams[0].particle
    const riverWidth =
      level.id === 'boat' ? level.roadWidth * WORLD_SCALE : Infinity
    const travel = s.position * WORLD_SCALE
    if (dt > 0) {
      for (let type = 0; type < STYLES.length; type++) {
        const drag = STYLES[type].drag
        this.decay[type] = Math.exp(-drag * dt)
        this.travel[type] = -Math.expm1(-drag * dt) / drag
      }
      for (let i = 0; i < this.count;) {
        const type = this.type[i]
        // Leave the wake on the course for its whole lifetime after the boat passes.
        if (
          this.age[i] + dt >= this.life[i] ||
          (type === Particle.Foam && Math.abs(this.x[i]) >= riverWidth) ||
          (type !== Particle.Foam && travel - this.z[i] > 42)
        ) {
          const last = --this.count
          for (const field of this.fields) field[i] = field[last]
          continue
        }
        this.advance(
          i++,
          dt,
          this.decay[type],
          this.travel[type],
          track,
          level,
          s.time,
        )
      }
    }
    while (
      this.pending[0] &&
      this.pending[0].time <= s.time + PENDING_TIME_EPSILON
    ) {
      const event = this.pending.shift()
      if (event) this.emitBurst(event, s.time, dt, track, level, profile)
    }
    this.emitStreams(s, heading, dt, track, level, profile)
    this.emitTraffic(traffic, s, dt, track, level, profile)
    this.previous = s
    this.previousHeading = heading
    this.points.visible = this.count > 0
    this.points.geometry.setDrawRange(0, this.count)
    if (!this.count) return

    for (let i = 0; i < this.count; i++) {
      const type = this.type[i]
      const style = STYLES[type]
      const t = this.age[i] / this.life[i]
      const foam = type === Particle.Foam
      const fadeIn = clamp(t / (foam ? 0.028 : 0.058), 0, 1)
      const fadeOut = 1 - t
      const alpha =
        style.opacity *
        fadeIn *
        (foam ? Math.sqrt(fadeOut) : fadeOut * Math.sqrt(fadeOut))
      const lifeSize =
        this.size[i] * lerp(0.82, style.growth, t) * lerp(0.72, 1, fadeIn)
      // Surface foam breaks up at the bank; airborne droplets may splash across it.
      const size = foam
        ? Math.min(lifeSize, 2 * Math.max(0, riverWidth - Math.abs(this.x[i])))
        : lifeSize
      const color = type === primary ? this.primaryTint : COLORS[type]
      const tone = this.tone[i]
      const z = travel - this.z[i]
      let courseX = 0
      if (course) {
        const row = courseRowAt(course, z)
        const index = Math.floor(row)
        const a = course[index]
        const b = course[index + 1]
        if (a && b) courseX = lerp(a.x, b.x, row - index)
      }
      this.positions.setXYZ(
        i,
        this.x[i] + courseX,
        this.y[i] - ground * WORLD_SCALE,
        z,
      )
      this.colors.setXYZ(i, color.r * tone, color.g * tone, color.b * tone)
      this.appearance.setXYZW(i, size, alpha, style.softness, style.aspect)
      this.details.setXY(i, style.shade, this.wakeDirection[i])
    }
    // Reuse the range and upload only the occupied portion of the shared buffer.
    this.uploadRange.count = this.count * this.sprites.stride
    this.sprites.updateRanges.length = 1
    this.sprites.updateRanges[0] = this.uploadRange
    this.sprites.needsUpdate = true
  }

  dispose(): void {
    this.points.geometry.dispose()
    this.points.material.dispose()
  }
}
