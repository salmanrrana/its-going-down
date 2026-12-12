import { makeRng } from '../core/math'
import { RAMP_MAX_LAUNCH_SCALE } from './constants'
import type {
  DifficultyDef,
  LevelDef,
  ObstacleKind,
  SceneryKind,
} from './types'

export const SEGMENT_LENGTH = 200
/** How many segments ahead we project. Tuned for depth without wasted fill. */
export const DRAW_DISTANCE = 240
/** Clear stretches at the beginning and end of the course. */
export const INTRO_SEGMENTS = 90
export const OUTRO_SEGMENTS = 60

export interface Prop<
  Kind extends ObstacleKind | SceneryKind = ObstacleKind | SceneryKind,
> {
  /** Lateral offset from centre, in world units. Player half-width is ~260. */
  x: number
  /** Visual scale multiplier. */
  scale: number
  kind: Kind
  /** Set once the player has passed/collected it, so it stops colliding. */
  spent: boolean
}

export interface Segment {
  index: number
  /** World-space z at the start of this segment. */
  z: number
  /** Curve delta applied per segment — accumulates into the road's x offset. */
  curve: number
  /** World height at this segment. */
  y: number
  /** Half-width of the drivable surface here. */
  width: number
  obstacles: Prop[]
  scenery: Prop<SceneryKind>[]
  /** Coins to collect on this row. */
  coins: Prop[]
  /** A launch ramp lives on the segment when set; x is its lateral centre. */
  ramp: { x: number; width: number; power: number } | null
}

export interface Track {
  segments: Segment[]
  totalLength: number
}

/**
 * How far beyond a ramp's edge a launched player can land if they counter-steer
 * from takeoff. Top sideways speed is steerRate / grip and air counter-steer
 * brakes it at steerRate × airControl × counterSteer; the extra 10% covers the
 * small centrifugal pull on curves.
 */
export function rampLandingReach({ physics }: LevelDef): number {
  const { steerRate, grip, airControl, counterSteer } = physics
  return (
    (1.1 * steerRate * 1000) / (2 * grip * grip * airControl * counterSteer)
  )
}

/** Segments after a ramp that its strongest launch can fly over, plus room to land. */
export function rampLandingClearanceSegments(
  level: LevelDef,
  difficulty: DifficultyDef,
): number {
  // Keep Easy's original landing room so a slower ride doesn't add obstacles.
  const speedScale =
    difficulty.id === 'easy'
      ? Math.max(difficulty.speedScale, 0.62)
      : difficulty.speedScale
  const maxSpeed = level.physics.topSpeed * speedScale * 1.08
  const maxFlightSeconds =
    (2 * level.physics.jumpImpulse * RAMP_MAX_LAUNCH_SCALE) /
    level.physics.gravity
  return Math.ceil((maxSpeed * maxFlightSeconds) / SEGMENT_LENGTH) + 6
}

/**
 * Smooth 1-D value noise, used for both curve and hills.
 *
 * The tables are explicitly zero-meaned. Curve is double-integrated to get the
 * road's lateral position, so even a small DC bias would accumulate
 * quadratically and sweep the whole run off-screen over a long track.
 */
function makeNoise(rng: () => number, octaves: number): (t: number) => number {
  const tables = Array.from({ length: octaves }, () => {
    const table = Array.from({ length: 256 }, () => rng() * 2 - 1)
    const mean = table.reduce((a, b) => a + b, 0) / table.length
    return table.map((v) => v - mean)
  })
  return (t: number): number => {
    let sum = 0
    let amp = 1
    let norm = 0
    for (let o = 0; o < octaves; o++) {
      const table = tables[o]
      const freq = Math.pow(2, o)
      const p = t * freq
      const i = Math.floor(p)
      const f = p - i
      // Smoothstep interpolation keeps the road free of visible kinks.
      const s = f * f * (3 - 2 * f)
      const a = table[((i % 256) + 256) % 256]
      const b = table[(((i + 1) % 256) + 256) % 256]
      sum += (a + (b - a) * s) * amp
      norm += amp
      amp *= 0.5
    }
    return sum / norm
  }
}

export function generateTrack(
  level: LevelDef,
  difficulty: DifficultyDef,
  seed: number,
): Track {
  const rng = makeRng(seed)
  const curveNoise = makeNoise(rng, 3)
  const hillNoise = makeNoise(rng, 3)
  const segments: Segment[] = []

  const count = level.length
  const rampLandingSegments = rampLandingClearanceSegments(level, difficulty)
  // Leading run-up with no hazards so the player can find their feet.
  const introSegments = INTRO_SEGMENTS
  // Clear final stretch so the finish never feels cheap.
  const outroSegments = OUTRO_SEGMENTS

  for (let i = 0; i < count; i++) {
    // Ease the curve and hills in from zero so the start is always straight.
    const ramp = Math.min(1, i / introSegments)
    const curve = curveNoise(i / 55) * 7.5 * level.curviness * ramp
    const y = hillNoise(i / 42) * 3400 * level.hilliness * ramp

    const seg: Segment = {
      index: i,
      z: i * SEGMENT_LENGTH,
      curve,
      y,
      width: level.roadWidth,
      obstacles: [],
      scenery: [],
      coins: [],
      ramp: null,
    }
    segments.push(seg)
  }

  // Keep the same four scenery draws per occupied slot across sports so
  // changing the decoration doesn't move a seeded ramp or hazard.
  dressCourse(segments, level, rng)

  // --- Ramps: spaced out, always centred enough to be hittable. ------------
  const rampSpacing = Math.round(150 / Math.max(level.rampRate, 0.2))
  for (let i = introSegments; i < count - outroSegments; i++) {
    if (i % rampSpacing !== 0) continue
    if (rng() > 0.8) continue
    const seg = segments[i]
    seg.ramp = {
      x: (rng() * 2 - 1) * seg.width * 0.5,
      width: seg.width * 0.42,
      power: 0.85 + rng() * 0.5,
    }
  }

  // --- Obstacles: the actual game. ----------------------------------------
  // Spacing shrinks with difficulty; we always leave a provably clear gap.
  const baseSpacing = 26
  const spacing = Math.max(
    7,
    Math.round(baseSpacing / Math.max(difficulty.obstacleScale, 0.2)),
  )

  // Vary the open stretches so hazards don't fall into a metronomic rhythm.
  const nextGap = () => Math.round(spacing * (0.95 + rng() * 0.35))
  for (let i = introSegments; i < count - outroSegments; i += nextGap()) {
    const seg = segments[i]
    if (seg.ramp) continue
    // Don't drop obstacles into a ramp's landing zone.
    let nearRamp = false
    for (
      let j = Math.max(0, i - rampLandingSegments);
      j < Math.min(count, i + 4);
      j++
    ) {
      if (segments[j].ramp) {
        nearRamp = true
        break
      }
    }
    if (nearRamp) continue

    const kinds = level.obstacles
    // Only Hard occasionally asks for a choice between two hazards.
    const cluster = difficulty.id === 'hard' && rng() < 0.35 ? 2 : 1

    // Two hazards at most leave at least three lanes open.
    const free = [0, 1, 2, 3, 4]
    const laneWidth = (seg.width * 2) / free.length

    for (let c = 0; c < cluster; c++) {
      const [lane] = free.splice(Math.floor(rng() * free.length), 1)
      const centre = -seg.width + laneWidth * (lane + 0.5)
      const jitter = (rng() * 2 - 1) * laneWidth * 0.16
      const kind = kinds[Math.floor(rng() * kinds.length)]
      seg.obstacles.push({
        x: centre + jitter,
        scale: 0.85 + rng() * 0.5,
        kind,
        spent: false,
      })
    }
  }

  // --- Coins: reward the racing line, and lure kids across the track. ------
  for (let i = introSegments; i < count - outroSegments; i += 62) {
    if (rng() > 0.72) continue
    const runLength = 5 + Math.floor(rng() * 5)
    const startX = (rng() * 2 - 1) * 0.6
    const endX = (rng() * 2 - 1) * 0.6
    for (let j = 0; j < runLength; j++) {
      // Five segments apart: any tighter and a run reads as one smeared ribbon
      // rather than a line of individual coins to chase.
      const idx = i + j * 5
      if (idx >= count - outroSegments) break
      const seg = segments[idx]
      if (seg.obstacles.length > 0) continue
      const t = j / Math.max(runLength - 1, 1)
      seg.coins.push({
        x: (startX + (endX - startX) * t) * seg.width,
        scale: 1,
        kind: 'crate',
        spent: false,
      })
    }
  }

  return { segments, totalLength: count * SEGMENT_LENGTH }
}

/** Large landmarks follow the route. Vegetation grows in irregular stands behind them. */
function dressCourse(
  segments: Segment[],
  level: LevelDef,
  rng: () => number,
): void {
  const width = level.roadWidth
  for (let i = 0; i < segments.length; i += 3) {
    const segment = segments[i]
    for (const side of [-1, 1]) {
      const place = (kind: SceneryKind, cross: number, scale = 1) => {
        segment.scenery.push({
          kind,
          x: side * width * cross,
          scale,
          spent: false,
        })
      }
      const block = i + (side > 0 ? 15 : 0)
      switch (level.id) {
        case 'snowboard':
          if (block % 156 === 30) place('chalet', 1.87, 1.65)
          if (i % 39 === 0) place('flag', 1.06, 0.62)
          break
        case 'skateboard':
          if (i % 18 === 6) place('streetlight', 1.12, 1.25)
          if (i % 6 === 0 && block % 60 < 51)
            place('building', 1.55, 1.45 + 0.38 * Math.sin(block * 1.9))
          break
        case 'rollerblade':
          if (side < 0 && i % 9 === 0 && i % 72 < 60)
            place('building', 1.98, 1.65 + 0.26 * Math.cos(i))
          if (block % 15 === 0) place('palm', 1.24, 1.52 + 0.32 * Math.sin(i))
          if (side < 0 && i % 30 === 6) place('streetlight', 1.12)
          if (side > 0 && i % 87 === 27) place('sail', 2.8 + Math.sin(i), 1.38)
          break
        case 'gokart':
          if (block % 120 === 30 || block % 120 === 45)
            place('grandstand', 1.66, 1.15)
          if (i % 6 === 0 && block % 120 < 84) place('barrier', 1.25)
          if (block % 30 === 0) place('flag', 1.31)
          break
        case 'boat':
          if (block % 57 === 0) place('buoy', 1.035, 1.25)
          if (block % 6 === 0)
            place(
              'canopy',
              1.84 + Math.sin(block) * 0.22,
              1.6 + Math.cos(i) * 0.44,
            )
          break
        case 'surf':
          if (i % 42 === 12) place('buoy', 1.06)
          if (side > 0 && i % 144 === 42) place('sail', 2.65, 1.24)
          break
        case 'car':
          if (i % 42 === 0) place('flag', 1.07, 0.68)
          if (block % 12 === 0 && Math.sin(block * 0.045) > -0.35)
            place('outcrop', 2.48, 1.48 + 0.55 * Math.cos(i * 0.14))
          break
      }

      if (rng() > 0.72) continue
      const choice = rng()
      const offset = rng()
      const scale = 0.75 + rng() * 0.9
      switch (level.id) {
        case 'snowboard': {
          const nearLodge = Math.abs((block % 156) - 30) < 9
          const cross = 1.38 + offset * 1.9 + Number(nearLodge)
          place(choice < 0.16 ? 'rock' : 'pine', cross, scale * 1.27)
          if (choice > 0.32) place('pine', cross + 0.52, scale * 1.62)
          break
        }
        case 'boat':
          place(
            choice < 0.55 ? 'palm' : 'reed',
            1.11 + offset * 0.32,
            scale * 1.4,
          )
          break
        case 'car':
          place(choice < 0.41 ? 'rock' : 'scrub', 1.21 + offset * 0.7, scale)
          break
        case 'gokart':
          place('poplar', 2.1 + offset * 0.85, scale)
          break
        case 'skateboard':
          if (i % 6 === 0) place('building', 2.42 + offset, scale * 1.9)
          break
      }
    }
  }
}
