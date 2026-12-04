import { Group, Mesh, type Material, type Scene } from 'three'
import { clamp, lerp } from '../core/math'
import { PLAYER_HALF_WIDTH, TRAFFIC_HALF_WIDTH } from '../game/constants'
import type { GameSnapshot } from '../game/contracts'
import type { RenderState } from '../game/render-state'
import { SEGMENT_LENGTH } from '../game/track'
import {
  TRAFFIC_CAPACITY,
  type TrafficTurn,
  type TrafficSnapshot,
} from '../game/traffic'
import type { LevelDef } from '../game/types'
import {
  coursePitchAt,
  courseRowAt,
  surfaceHeight,
  VISIBLE_SEGMENTS,
  WORLD_SCALE,
  type CoursePoint,
} from './course'
import { createRiderVisual, type RiderVisual } from './rider'

export const TRAFFIC_RIG_SCALE = TRAFFIC_HALF_WIDTH / PLAYER_HALF_WIDTH

export interface TrafficSpraySource {
  readonly id: number
  readonly state: RenderState
}

interface Slot extends TrafficSpraySource {
  id: number
  frame: Group
  visual: RiderVisual
  materials: Material[]
  state: { -readonly [Key in keyof RenderState]: RenderState[Key] }
}

/** Wind into a turn during the tell, then hand the pose back to actual lateral movement. */
function turnSignal(turn: TrafficTurn | null): number {
  if (!turn) return 0
  const lead = clamp(turn.elapsed / Math.min(turn.tell, 0.14), 0, 1)
  const release = clamp((turn.elapsed - turn.tell) / 0.2, 0, 1)
  return Math.sign(turn.to - turn.from) * lead * (1 - release)
}

/** Match fixed-tick poses without allocating a search callback per visible rider. */
function riderById(
  riders: readonly TrafficSnapshot[],
  id: number,
): TrafficSnapshot | undefined {
  for (const rider of riders) if (rider.id === id) return rider
}

/** Reuse sport rigs and pose state across riders, with one pose per stable simulation ID. */
export class TrafficVisuals {
  private readonly slots: Slot[] = []
  private readonly visible: TrafficSpraySource[] = []

  constructor(
    private readonly scene: Scene,
    private readonly castShadows: boolean,
  ) {}

  /** Allocate the pool once per sport when that run first spawns traffic in the fog. */
  private load(level: LevelDef): void {
    for (let i = 0; i < TRAFFIC_CAPACITY; i++) {
      const visual = createRiderVisual(level.id, level.physics.bob)
      visual.root.scale.multiplyScalar(TRAFFIC_RIG_SCALE)
      const frame = new Group()
      frame.add(visual.root)
      frame.visible = false
      const materials = new Set<Material>()
      visual.root.traverse((part) => {
        if (!this.castShadows) part.castShadow = false
        if (part instanceof Mesh) {
          if (Array.isArray(part.material)) {
            for (const material of part.material) materials.add(material)
          } else materials.add(part.material)
        }
      })
      // Hashed coverage lets distant silhouettes disappear into the sky as well as the road fog.
      for (const material of materials) material.alphaHash = true
      this.scene.add(frame)
      this.slots.push({
        id: -1,
        visual,
        frame,
        materials: [...materials],
        state: {
          position: 0,
          playerX: 0,
          playerY: 0,
          speed: 0,
          speed01: 0,
          lateralVelocity: 0,
          verticalVelocity: 0,
          steer: 0,
          carve: 0,
          landingImpact: 0,
          lean: 0,
          spin: 0,
          time: 0,
          hurt: 0,
          shake: 0,
          airborne: false,
        },
      })
    }
  }

  /** Keep a rider's rig even when the simulation reorders the traffic list. */
  private slotFor(id: number): Slot | undefined {
    let free: Slot | undefined
    for (const slot of this.slots) {
      if (slot.id === id) return slot
      if (slot.id === -1) free ??= slot
    }
    return free
  }

  /** Release slot assignments when a new run reuses the same sport. */
  reset(): void {
    for (const slot of this.slots) {
      slot.id = -1
      slot.frame.visible = false
    }
  }

  /** Place interpolated riders on the same curved and banked surface as the road mesh. */
  render(
    previous: GameSnapshot,
    current: GameSnapshot,
    player: RenderState,
    points: readonly CoursePoint[],
    alpha: number,
    delta: number,
  ): readonly TrafficSpraySource[] {
    this.visible.length = 0
    const level = current.level
    if (!this.slots.length && current.traffic.length) this.load(level)
    for (const slot of this.slots) {
      slot.frame.visible = false
      if (slot.id !== -1 && !riderById(current.traffic, slot.id)) slot.id = -1
    }

    for (const rider of current.traffic) {
      const before = riderById(previous.traffic, rider.id) ?? rider
      const position = lerp(before.position, rider.position, alpha)
      const z = (player.position - position) * WORLD_SCALE
      const row = courseRowAt(points, z)
      const index = Math.floor(row)
      const a = points[index]
      const b = points[index + 1]
      // Beyond the course mesh, the rider is still outside encounter distance.
      if (!a || !b) continue
      const slot = this.slotFor(rider.id)
      if (!slot) continue
      const { state, visual, frame } = slot
      if (slot.id !== rider.id) {
        slot.id = rider.id
        visual.setColor(rider.color)
        visual.reset()
      }
      state.position = position
      state.playerX = lerp(before.x, rider.x, alpha)
      state.speed = lerp(before.speed, rider.speed, alpha)
      state.speed01 = state.speed / level.physics.topSpeed
      state.lateralVelocity = lerp(
        before.lateralVelocity,
        rider.lateralVelocity,
        alpha,
      )
      state.steer = lerp(before.steer, rider.steer, alpha)
      const signal = lerp(
        turnSignal(before.turn),
        turnSignal(rider.turn),
        alpha,
      )
      state.carve = clamp(
        state.steer * 0.68 + state.lateralVelocity / 3500 + signal * 0.42,
        -1,
        1,
      )
      state.lean = state.carve * level.physics.lean
      state.time = player.time

      const fraction = row - index
      const cross = state.playerX / level.roadWidth
      const courseX = lerp(a.x, b.x, fraction)
      const height = surfaceHeight(level, a, b, fraction, cross, state.time)
      // Interpolate the endpoint tangents as well as the position when crossing mesh rows.
      const rear = points[index - 1] ?? a
      const front = points[index + 2] ?? b
      const yaw = Math.atan(
        lerp(
          (rear.x - b.x) / (rear.z - b.z),
          (a.x - front.x) / (a.z - front.z),
          fraction,
        ),
      )
      const forwardZ = Math.cos(yaw)
      const motion = visual.update(
        state,
        delta,
        coursePitchAt(current.track, position, forwardZ),
      )
      frame.position.set(
        courseX + state.playerX * WORLD_SCALE,
        height + motion.lift * visual.root.scale.y,
        z,
      )
      // Rows measure width along world X. Perpendicular clearance narrows with the bend.
      frame.rotation.y = yaw
      frame.scale.x = forwardZ
      // Roll the entire rig onto its side, including hulls and wheeled vehicles.
      const fall = clamp(
        lerp(before.fallSeconds ?? 0, rider.fallSeconds ?? 0, alpha) / 0.32,
        0,
        1,
      )
      visual.root.rotation.set(
        motion.pitch,
        motion.heading - signal * 0.23,
        lerp(motion.roll, ((rider.id % 2 ? 1 : -1) * Math.PI) / 2, fall),
        'YXZ',
      )
      // The last row moves by one segment as the course rebases. Fade out before its nearest position.
      const coverage = clamp(
        ((VISIBLE_SEGMENTS - 1) * SEGMENT_LENGTH * WORLD_SCALE + z) / 48,
        0,
        1,
      )
      if (slot.materials[0].opacity !== coverage)
        for (const material of slot.materials) material.opacity = coverage
      frame.visible = true
      this.visible.push(slot)
    }
    return this.visible
  }

  /** Dispose each rig's geometry and materials on a sport change or renderer shutdown. */
  dispose(): void {
    for (const { visual, frame } of this.slots) {
      this.scene.remove(frame)
      visual.dispose()
    }
    this.slots.length = 0
    this.visible.length = 0
  }
}
