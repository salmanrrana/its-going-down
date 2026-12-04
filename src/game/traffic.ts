import { clamp, damp, lerp, makeRng, moveTowards } from '../core/math'
import {
  OBSTACLE_HALF_WIDTH,
  PLAYER_HALF_WIDTH,
  TRAFFIC_HALF_WIDTH,
} from './constants'
import {
  DRAW_DISTANCE,
  INTRO_SEGMENTS,
  OUTRO_SEGMENTS,
  rampLandingClearanceSegments,
  rampLandingReach,
  SEGMENT_LENGTH,
  type Track,
} from './track'
import type { DifficultyDef, LevelDef, TrafficConfig } from './types'

export const TRAFFIC_SPAWN_DISTANCE = DRAW_DISTANCE * SEGMENT_LENGTH
export const TRAFFIC_CAPACITY = 12
/** Keep clear of static hazards before the nose reaches them and until the tail passes. */
const GATE_MARGIN = 600
const HEADWAY = 2200
const BRAKE = 6200
/** Evenly spaced rider lanes, edge to edge, all fully on the surface. */
const LANES = 13
const PALETTE = [0x397ce5, 0xc454c5, 0x13a27c, 0xefb329, 0xcd3a4e, 0x446ad1]

export interface TrafficTurn {
  readonly from: number
  readonly to: number
  readonly tell: number
  readonly duration: number
  readonly elapsed: number
}

export interface TrafficSnapshot {
  readonly id: number
  readonly color: number
  readonly position: number
  readonly x: number
  readonly speed: number
  readonly lateralVelocity: number
  readonly steer: number
  readonly turn: TrafficTurn | null
  readonly fallSeconds: number | null
  readonly spent: boolean
}

interface Rider {
  id: number
  color: number
  position: number
  x: number
  speed: number
  lateralVelocity: number
  steer: number
  turn: TrafficTurn | null
  fallSeconds: number | null
  spent: boolean
  cruise: number
  nextWeave: number
  gate: number
}

interface Span {
  left: number
  right: number
}

/** A stretch of course where rider centres must stay out of the blocked spans. */
interface Gate {
  start: number
  end: number
  blocked: Span[]
}

interface TrafficPlayer {
  position: number
  x: number
  lateralVelocity: number
}

/** Block rider centres that would touch an obstacle or squeeze the only wide gap below `minimum`. */
function clusterBlocks(
  obstacles: Span[],
  width: number,
  minimum: number,
): Span[] {
  const blocked = obstacles.map(({ left, right }) => ({
    left: left - TRAFFIC_HALF_WIDTH,
    right: right + TRAFFIC_HALF_WIDTH,
  }))
  const wide: Span[] = []
  let edge = -width
  const sorted = [...obstacles].sort((a, b) => a.left - b.left)
  for (const { left, right } of [...sorted, { left: width, right: width }]) {
    const end = Math.min(width, left)
    if (end - edge >= minimum) wide.push({ left: edge, right: end })
    edge = Math.max(edge, right)
  }
  // A rider can only sit in one gap, so a second wide gap always stays open.
  if (wide.length > 1) return blocked
  // Keep riders out entirely if a custom course leaves no wide gap at all.
  if (!wide.length) return [{ left: -Infinity, right: Infinity }]
  const [gap] = wide
  const left = gap.right - minimum - TRAFFIC_HALF_WIDTH
  const right = gap.left + minimum + TRAFFIC_HALF_WIDTH
  if (left <= right) blocked.push({ left, right })
  return blocked
}

/**
 * Build the course's gates in order. Ramp landings block the ramp plus the
 * corridor a launched player can always land in, clusters block their
 * obstacles and the last passing gap, and the outro blocks its middle half.
 * Each leaves on-road lanes open, so riders never leave the surface.
 */
function createGates(
  track: Track,
  level: LevelDef,
  difficulty: DifficultyDef,
): Gate[] {
  const clearance =
    rampLandingClearanceSegments(level, difficulty) * SEGMENT_LENGTH
  const landing =
    rampLandingReach(level) + PLAYER_HALF_WIDTH + TRAFFIC_HALF_WIDTH
  const minimum = Math.max(difficulty.minGap, 2 * PLAYER_HALF_WIDTH + 60)
  const gates: Gate[] = []
  for (const { z, width, ramp, obstacles } of track.segments) {
    if (ramp) {
      const reach = ramp.width + landing
      gates.push({
        start: z - GATE_MARGIN,
        end: z + clearance + GATE_MARGIN,
        blocked: [{ left: ramp.x - reach, right: ramp.x + reach }],
      })
    }
    if (obstacles.length) {
      const spans = obstacles.map(({ x, scale }) => ({
        left: x - OBSTACLE_HALF_WIDTH * scale,
        right: x + OBSTACLE_HALF_WIDTH * scale,
      }))
      gates.push({
        start: z - GATE_MARGIN,
        end: z + GATE_MARGIN,
        blocked: clusterBlocks(spans, width, minimum),
      })
    }
  }
  const middle = level.roadWidth / 2 + TRAFFIC_HALF_WIDTH
  gates.push({
    start: track.totalLength - OUTRO_SEGMENTS * SEGMENT_LENGTH,
    end: Infinity,
    blocked: [{ left: -middle, right: middle }],
  })
  return gates
}

/** Sample a signalled lane change, including its stationary lead-in. */
export function trafficXAt(
  rider: TrafficSnapshot,
  secondsAhead: number,
): number {
  const turn = rider.turn
  if (!turn) return rider.x
  const t = clamp(
    (turn.elapsed + secondsAhead - turn.tell) / turn.duration,
    0,
    1,
  )
  return lerp(turn.from, turn.to, t * t * (3 - 2 * t))
}

/** Return the within-tick contact time when the longitudinal ordering flips. */
export function trafficCrossing(
  previousGap: number,
  gap: number,
): number | null {
  if ((previousGap > 0 && gap <= 0) || (previousGap < 0 && gap >= 0)) {
    return previousGap / (previousGap - gap)
  }
  return null
}

/** Own the seeded rider schedule and advance it on the same clock as the player. */
export class Traffic {
  private readonly riders: Rider[] = []
  private readonly rng: () => number
  private readonly gates: Gate[]
  private readonly lanes: number[]
  private readonly topSpeed: number
  private nextSpawn = 0
  private nextId = 0
  private time = 0

  constructor(
    private readonly track: Track,
    level: LevelDef,
    difficulty: DifficultyDef,
    private readonly config: TrafficConfig,
    seed: number,
  ) {
    this.gates = createGates(track, level, difficulty)
    this.rng = makeRng(seed ^ 0x7651fad3)
    this.topSpeed = level.physics.topSpeed * difficulty.speedScale
    const edge = level.roadWidth - TRAFFIC_HALF_WIDTH
    const middle = (LANES - 1) / 2
    this.lanes = Array.from(
      { length: LANES },
      (_, lane) => ((lane - middle) / middle) * edge,
    )
  }

  /** Read live values for assist and collision within the current simulation tick. */
  get active(): readonly TrafficSnapshot[] {
    return this.riders
  }

  /** Copy only visible and collision state for interpolation and exact crossings. */
  snapshot(): readonly TrafficSnapshot[] {
    return this.riders.map(
      ({
        id,
        color,
        position,
        x,
        speed,
        lateralVelocity,
        steer,
        turn,
        fallSeconds,
        spent,
      }) => ({
        id,
        color,
        position,
        x,
        speed,
        lateralVelocity,
        steer,
        turn,
        fallSeconds,
        spent,
      }),
    )
  }

  /** Retire a successful jump from later collision checks. */
  spend(id: number): void {
    const rider = this.riders.find((other) => other.id === id)
    if (rider) rider.spent = true
  }

  /** Cancel lane changes and start the slide at the point of impact. */
  knockDown(id: number): void {
    const rider = this.riders.find((other) => other.id === id)
    if (!rider || rider.spent) return
    rider.spent = true
    rider.fallSeconds = 0
    rider.turn = null
    rider.steer = 0
    rider.lateralVelocity = 0
  }

  /** Advance front to back so the following rider can yield to its leader's new position. */
  step(dt: number, player: TrafficPlayer): void {
    if (dt <= 0) return
    this.time += dt
    for (let i = this.riders.length - 1; i >= 0; i--) {
      const rider = this.riders[i]
      if (
        rider.position < player.position - 5200 ||
        rider.position > this.track.totalLength + TRAFFIC_SPAWN_DISTANCE
      ) {
        this.riders.splice(i, 1)
      }
    }
    let leader: Rider | undefined
    for (const rider of this.riders) {
      if (rider.fallSeconds !== null) {
        rider.fallSeconds += dt
        rider.speed = Math.max(0, rider.speed - BRAKE * 3 * dt)
        rider.position += rider.speed * dt
        continue
      }
      this.advance(rider, leader, dt, player)
      leader = rider
    }
    if (player.position >= this.nextSpawn) {
      this.nextSpawn =
        player.position +
        this.config.spawnSpacing * lerp(0.68, 1.32, this.rng())
      this.spawn(player.position)
    }
  }

  /**
   * Return how far a lateral sweep from x to target can travel before entering
   * a gate that blocks it. `gateIndex` is the first gate not yet passed.
   */
  private clearUntil(
    gateIndex: number,
    from: number,
    to: number,
    x: number,
    target: number,
  ): number {
    const left = Math.min(x, target)
    const right = Math.max(x, target)
    for (let i = gateIndex; i < this.gates.length; i++) {
      const gate = this.gates[i]
      if (gate.start > to) break
      if (gate.end < from) continue
      for (const blocked of gate.blocked) {
        if (left <= blocked.right && right >= blocked.left) {
          return Math.max(from, gate.start - 1)
        }
      }
    }
    return to
  }

  /** Pick an open starting lane beyond the draw distance, clear of gates and other riders. */
  private spawn(playerPosition: number): void {
    if (this.riders.length >= Math.min(this.config.maxRiders, TRAFFIC_CAPACITY))
      return
    const start = Math.max(
      INTRO_SEGMENTS * SEGMENT_LENGTH,
      playerPosition + TRAFFIC_SPAWN_DISTANCE + this.rng() * 2500,
    )
    const limit = Math.min(
      start + 9500,
      this.track.totalLength - OUTRO_SEGMENTS * SEGMENT_LENGTH,
    )
    const [slow, fast] = this.config.speedRange
    const cruise = this.topSpeed * lerp(slow, fast, this.rng())
    let position = start
    while (position < limit) {
      const neighbor = this.riders.find(
        (rider) => Math.abs(rider.position - position) < HEADWAY,
      )
      if (neighbor) {
        position = neighbor.position + HEADWAY + 1
        continue
      }
      const gate = this.gates.findIndex((zone) => zone.end >= position)
      const zone = this.gates[gate]
      // A spawn must be in an open stretch, even if the lane could pass the gate.
      if (zone.start <= position) {
        position = zone.end + 1
        continue
      }
      const end = position + cruise * 0.72
      const safe = this.lanes.filter(
        (x) => this.clearUntil(gate, position, end, x, x) >= end,
      )
      if (!safe.length) {
        position = zone.end + 1
        continue
      }
      const index = this.riders.findIndex((rider) => rider.position < position)
      this.riders.splice(index < 0 ? this.riders.length : index, 0, {
        id: this.nextId++,
        color: PALETTE[Math.floor(this.rng() * PALETTE.length)],
        position,
        x: safe[Math.floor(this.rng() * safe.length)],
        speed: cruise,
        lateralVelocity: 0,
        steer: 0,
        turn: null,
        fallSeconds: null,
        spent: false,
        cruise,
        nextWeave:
          this.time + this.config.weaveInterval * lerp(0.55, 1.45, this.rng()),
        gate,
      })
      return
    }
  }

  /** Hold the current lane near an overtake unless the entire move stays away from the player. */
  private canSignal(rider: Rider, to: number, player: TrafficPlayer): boolean {
    const gap = rider.position - player.position
    const window = this.config.reactionSeconds + this.config.tellSeconds
    const closing = gap >= 0 ? this.topSpeed * 1.08 - rider.speed : rider.speed
    if (Math.abs(gap) > Math.max(0, closing) * window + GATE_MARGIN) return true
    const projected =
      player.x + player.lateralVelocity * this.config.reactionSeconds
    const clearance = PLAYER_HALF_WIDTH + TRAFFIC_HALF_WIDTH + 120
    return (
      Math.max(rider.x, to) < Math.min(player.x, projected) - clearance ||
      Math.min(rider.x, to) > Math.max(player.x, projected) + clearance
    )
  }

  /**
   * Telegraph optional weaves early. When a gate blocks the current lane, pick
   * the lane with the most runway past it for the least movement instead.
   */
  private chooseTurn(rider: Rider, player: TrafficPlayer): TrafficTurn | null {
    const { position, x, cruise, gate } = rider
    const horizon = position + cruise * 3
    const heldUntil = this.clearUntil(gate, position, horizon, x, x)
    const avoiding = heldUntil < position + cruise * 2.1
    if (!avoiding && this.time < rider.nextWeave) return null

    let best: TrafficTurn | null = null
    let bestScore = -Infinity
    for (const to of this.lanes) {
      if (to === x || !this.canSignal(rider, to, player)) continue
      const distance = Math.abs(to - x)
      const tell = this.config.tellSeconds
      // Smoothstep peaks at 1.5 times the average lateral speed.
      const duration = Math.max(
        0.22,
        (1.5 * distance) / this.config.lateralSpeed,
      )
      const end = position + cruise * (tell + duration)
      const turningUntil = this.clearUntil(gate, position, end, x, to)
      if (this.clearUntil(gate, position, position + 0.5, x, to) <= position)
        continue
      if (!avoiding && turningUntil < end) continue
      const runway = this.clearUntil(
        gate,
        turningUntil,
        Math.max(horizon, end),
        to,
        to,
      )
      if (
        avoiding ? runway <= heldUntil : runway < turningUntil + cruise * 0.55
      )
        continue
      const score = avoiding
        ? Math.min(runway - heldUntil, cruise * 0.85) -
          distance * 1.3 -
          (end - turningUntil) * 0.8
        : this.rng() * 1000 - Math.abs(distance - 820)
      if (score <= bestScore) continue
      bestScore = score
      best = { from: x, to, tell, duration, elapsed: 0 }
    }
    if (!avoiding || best) {
      const interval = best
        ? this.config.weaveInterval * lerp(0.55, 1.45, this.rng())
        : 0.2
      rider.nextWeave = this.time + interval
    }
    return best
  }

  /** Apply the visible tell, ease laterally, and brake if a gate or leader is still in the way. */
  private advance(
    rider: Rider,
    leader: Rider | undefined,
    dt: number,
    player: TrafficPlayer,
  ): void {
    while (this.gates[rider.gate].end < rider.position) rider.gate++
    const previousX = rider.x
    const turn = rider.turn
    if (turn) {
      rider.turn = { ...turn, elapsed: turn.elapsed + dt }
      rider.x = trafficXAt(rider, 0)
      if (rider.turn.elapsed >= turn.tell + turn.duration) {
        // Land exactly on the lane so lane comparisons and edges stay exact.
        rider.x = turn.to
        rider.turn = null
      }
    } else {
      rider.turn = this.chooseTurn(rider, player)
    }
    rider.lateralVelocity = (rider.x - previousX) / dt

    const direction = rider.turn
      ? Math.sign(rider.turn.to - rider.turn.from)
      : 0
    rider.steer = damp(rider.steer, direction * 0.82, 13, dt)
    const limit = this.clearUntil(
      rider.gate,
      rider.position,
      rider.position + rider.cruise * 1.5,
      previousX,
      rider.turn?.to ?? rider.x,
    )
    const brakeForGate = Math.sqrt(2 * BRAKE * (limit - rider.position))
    const leaderLimit = leader ? leader.position - HEADWAY : Infinity
    const brakeForLeader = leader
      ? leader.speed +
        Math.sqrt(2 * BRAKE * Math.max(0, leaderLimit - rider.position))
      : Infinity
    const desired = Math.min(rider.cruise, brakeForGate, brakeForLeader)
    const speed = moveTowards(rider.speed, desired, BRAKE * dt)
    // Hard limits also cover the last fractional step at a boundary.
    const next = Math.max(
      rider.position,
      Math.min(rider.position + speed * dt, limit, leaderLimit),
    )
    rider.speed = (next - rider.position) / dt
    rider.position = next
  }
}
