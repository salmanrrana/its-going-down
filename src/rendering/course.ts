import { clamp, lerp } from '../core/math'
import { SEGMENT_LENGTH, type Track } from '../game/track'
import type { LevelDef } from '../game/types'

export const WORLD_SCALE = 0.008
export const VISIBLE_SEGMENTS = 170
export interface CoursePoint {
  x: number
  y: number
  z: number
  index: number
}

/** Rebase around the collision position each frame to keep long runs precise. */
export function sampleCourse(
  track: Track,
  position: number,
  points: CoursePoint[],
): number {
  const base = Math.min(
    Math.floor(position / SEGMENT_LENGTH),
    track.segments.length - 1,
  )
  const fraction = (position % SEGMENT_LENGTH) / SEGMENT_LENGTH
  const current = track.segments[base]
  const next = track.segments[Math.min(base + 1, track.segments.length - 1)]
  const ground = lerp(current.y, next.y, fraction)
  let x = -current.curve * fraction
  let dx = current.curve
  for (let i = -20; i <= VISIBLE_SEGMENTS; i++) {
    const index = Math.max(0, Math.min(base + i, track.segments.length - 1))
    const segment = track.segments[index]
    // Extend the course past either endpoint for the chase camera and finish.
    const z = (base + i) * SEGMENT_LENGTH
    const point = points[i + 20] ?? { x: 0, y: 0, z: 0, index: 0 }
    point.x = x * WORLD_SCALE
    point.y = (segment.y - ground) * WORLD_SCALE
    point.z = -(z - position) * WORLD_SCALE
    point.index = index
    points[i + 20] = point
    if (i >= 0) {
      if (i > 0) dx += segment.curve
      x += dx
    }
  }
  return ground
}

/** Sample the road height between track rows, in simulation units. */
export function courseHeightAt(track: Track, position: number): number {
  const row = clamp(position / SEGMENT_LENGTH, 0, track.segments.length - 1)
  const index = Math.floor(row)
  const next = track.segments[index + 1] ?? track.segments[index]
  return lerp(track.segments[index].y, next.y, row - index)
}

/** Read the ground pitch across a rider's footprint. */
export function coursePitchAt(track: Track, position: number): number {
  const span = SEGMENT_LENGTH * 1.35
  return Math.atan2(
    courseHeightAt(track, position + span) -
      courseHeightAt(track, position - span),
    span * 2,
  )
}

/** Convert a camera-relative z into a fractional row in the rendered course. */
export function courseRowAt(points: readonly CoursePoint[], z: number): number {
  return (points[0].z - z) / (SEGMENT_LENGTH * WORLD_SCALE)
}

/** Add the rendered bank and water shape above the longitudinal course height. */
export function surfaceOffset(
  level: LevelDef,
  row: number,
  cross: number,
  time: number,
): number {
  const snow = level.id === 'snowboard'
  const side = Math.abs(cross)
  const bank = Math.max(0, side - 1.07)
  const facets =
    bank > 0
      ? Math.sin(row * 0.24 + cross) * Math.min(bank, 2) * (snow ? 1.7 : 0.45)
      : 0
  const face =
    level.id === 'surf' && cross < -1 ? Math.pow(-cross - 1, 1.3) * 3 : 0
  const ripple =
    level.water && side < 1
      ? Math.sin(row * 0.35 + time * 2 + cross * 2) * 0.14 * (1 - side)
      : 0
  return bank * (snow ? 2.1 : level.water ? 0.9 : 0.18) + facets + ripple + face
}

/** Turn the rig toward its travel direction, with steer leading a change in direction. */
export function travelHeading(
  speed: number,
  lateralVelocity: number,
  steer: number,
): number {
  const course = Math.atan2(lateralVelocity, Math.max(speed, 1500))
  return -clamp(course * 0.73 + steer * 0.18, -0.7, 0.7)
}
