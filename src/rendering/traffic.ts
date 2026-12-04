import type { Scene } from 'three'
import { clamp, lerp } from '../core/math'
import type { GameSnapshot } from '../game/contracts'
import type { RenderState } from '../game/render-state'
import { SEGMENT_LENGTH } from '../game/track'
import { TRAFFIC_CAPACITY } from '../game/traffic'
import type { LevelDef } from '../game/types'
import {
  coursePitchAt,
  courseRowAt,
  surfaceOffset,
  WORLD_SCALE,
  type CoursePoint,
} from './course'
import { createRiderVisual, type RiderVisual } from './rider'

export interface TrafficSpraySource {
  readonly id: number
  readonly state: RenderState
}

interface Slot extends TrafficSpraySource {
  id: number
  visual: RiderVisual
  state: { -readonly [Key in keyof RenderState]: RenderState[Key] }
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
      visual.root.visible = false
      if (!this.castShadows) {
        visual.root.traverse((part) => {
          part.castShadow = false
        })
      }
      this.scene.add(visual.root)
      this.slots.push({
        id: -1,
        visual,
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

  /** Release slot assignments when a new run reuses the same sport. */
  reset(): void {
    for (const slot of this.slots) {
      slot.id = -1
      slot.visual.root.visible = false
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
      slot.visual.root.visible = false
      if (!current.traffic.some((rider) => rider.id === slot.id)) slot.id = -1
    }

    for (const rider of current.traffic) {
      const before =
        previous.traffic.find((other) => other.id === rider.id) ?? rider
      const position = lerp(before.position, rider.position, alpha)
      const z = (player.position - position) * WORLD_SCALE
      const row = courseRowAt(points, z)
      const index = Math.floor(row)
      const a = points[index]
      const b = points[index + 1]
      // Beyond the course mesh, the rider is still outside encounter distance.
      if (!a || !b) continue
      const slot =
        this.slots.find((candidate) => candidate.id === rider.id) ??
        this.slots.find((candidate) => candidate.id === -1)
      if (!slot) continue
      const { state, visual } = slot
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
      state.carve = clamp(
        state.steer * 0.68 + state.lateralVelocity / 3500,
        -1,
        1,
      )
      state.lean = state.carve * level.physics.lean
      state.time = player.time

      const fraction = row - index
      const cross = state.playerX / level.roadWidth
      const courseX = lerp(a.x, b.x, fraction)
      const height =
        lerp(a.y, b.y, fraction) +
        lerp(
          surfaceOffset(level, a.index, cross, state.time),
          surfaceOffset(level, b.index, cross, state.time),
          fraction,
        )
      const motion = visual.update(
        state,
        delta,
        coursePitchAt(current.track, position),
      )
      const yaw = Math.atan2(a.x - b.x, SEGMENT_LENGTH * WORLD_SCALE)
      visual.root.position.set(
        courseX + state.playerX * WORLD_SCALE,
        height + motion.lift,
        z,
      )
      visual.root.rotation.set(
        motion.pitch,
        yaw + motion.heading,
        motion.roll,
        'YXZ',
      )
      visual.root.visible = true
      this.visible.push(slot)
    }
    return this.visible
  }

  /** Dispose each rig's geometry and materials on a sport change or renderer shutdown. */
  dispose(): void {
    for (const { visual } of this.slots) {
      this.scene.remove(visual.root)
      visual.dispose()
    }
    this.slots.length = 0
    this.visible.length = 0
  }
}
