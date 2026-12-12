import { clamp, lerp } from '../core/math'
import { SEGMENT_LENGTH, type Track } from '../game/track'
import type { LevelDef } from '../game/types'

export const WORLD_SCALE = 0.008
/** Keep enough ground behind the rider for the widest portrait camera boom. */
export const REAR_SEGMENTS = 32
export const VISIBLE_SEGMENTS = 170
export const CROSS_SECTION = [
  -14, -5, -3, -2.2, -1.8, -1.4, -1.07, -1, -0.5, 0, 0.5, 1, 1.07, 1.4, 2, 5,
  14,
]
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
  const rearX = -lerp(
    track.segments[Math.max(0, base - 1)].curve,
    current.curve,
    fraction,
  )
  let x = -current.curve * fraction
  let dx = current.curve
  for (let i = -REAR_SEGMENTS; i <= VISIBLE_SEGMENTS; i++) {
    const index = Math.max(0, Math.min(base + i, track.segments.length - 1))
    const segment = track.segments[index]
    // Extend the course past either endpoint for the chase camera and finish.
    const z = (base + i) * SEGMENT_LENGTH
    const point = points[i + REAR_SEGMENTS] ?? { x: 0, y: 0, z: 0, index: 0 }
    point.x = (i < 0 ? rearX : x) * WORLD_SCALE
    point.y = (segment.y - ground) * WORLD_SCALE
    point.z = -(z - position) * WORLD_SCALE
    point.index = index
    points[i + REAR_SEGMENTS] = point
    if (i >= 0) {
      // Unwind the outgoing bend continuously as the player's reference row changes.
      if (i === 1) dx -= current.curve * fraction
      if (i > 0) dx += segment.curve
      x += dx
    }
  }
  return ground
}

/** Locate a lateral offset in the mesh's non-uniform cross section. */
export function courseColumnAt(cross: number): number {
  let col = 0
  while (col < CROSS_SECTION.length - 2 && cross > CROSS_SECTION[col + 1]) col++
  return (
    col +
    clamp(
      (cross - CROSS_SECTION[col]) /
        (CROSS_SECTION[col + 1] - CROSS_SECTION[col]),
      0,
      1,
    )
  )
}

/** Sample the same triangle that the terrain mesh draws under a wheel or hull. */
export function surfaceHeight(
  level: LevelDef,
  a: CoursePoint,
  b: CoursePoint,
  fraction: number,
  cross: number,
  time: number,
): number {
  const ground = lerp(a.y, b.y, fraction)
  if (!level.water && Math.abs(cross) <= 1.07) return ground
  const column = courseColumnAt(cross)
  const col = Math.min(Math.floor(column), CROSS_SECTION.length - 2)
  const left = CROSS_SECTION[col]
  const right = CROSS_SECTION[col + 1]
  const u = column - col
  const frontRight = surfaceOffset(level, a.index, right, time)
  const backLeft = surfaceOffset(level, b.index, left, time)
  if (u + fraction <= 1) {
    const corner = surfaceOffset(level, a.index, left, time)
    return (
      ground +
      corner +
      (frontRight - corner) * u +
      (backLeft - corner) * fraction
    )
  }
  const corner = surfaceOffset(level, b.index, right, time)
  return (
    ground +
    corner +
    (backLeft - corner) * (1 - u) +
    (frontRight - corner) * (1 - fraction)
  )
}

/** Sample the road height between track rows, in simulation units. */
export function courseHeightAt(track: Track, position: number): number {
  const row = clamp(position / SEGMENT_LENGTH, 0, track.segments.length - 1)
  const index = Math.floor(row)
  const next = track.segments[index + 1] ?? track.segments[index]
  return lerp(track.segments[index].y, next.y, row - index)
}

/** Read the ground pitch across the footprint, accounting for distance travelled around a bend. */
export function coursePitchAt(
  track: Track,
  position: number,
  forwardZ = 1,
): number {
  const span = SEGMENT_LENGTH * 1.35
  return Math.atan2(
    (courseHeightAt(track, position + span) -
      courseHeightAt(track, position - span)) *
      forwardZ,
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
  if (level.id === 'surf' && side > 1) {
    if (cross > 0)
      return Math.sin(row * 0.1 + cross + time) * Math.min(bank, 1) * 0.35
    // The breaking crest moves along the left shoulder, clear of the riding line.
    const crest = 12 + 2.4 * Math.sin(row * 0.07 + time * 1.1)
    return (
      crest * Math.exp(-(((cross + 2.2) * 1.55) ** 2)) * Math.min(bank * 3, 1)
    )
  }
  if (level.id === 'rollerblade' && cross > 1.4)
    return -Math.min(1, (cross - 1.4) * 2)
  const ripple =
    level.water && side < 1
      ? Math.sin(row * 0.35 + time * 2 + cross * 2) * 0.14 * (1 - side)
      : 0
  return bank * (snow ? 2.1 : level.water ? 0.9 : 0.18) + facets + ripple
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
