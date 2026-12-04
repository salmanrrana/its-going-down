import { beforeAll, describe, expect, it } from 'vitest'
import { FIXED_STEP_SECONDS as DT } from '../src/core/fixed-step'
import { clamp, damp } from '../src/core/math'
import {
  JUMP_CLEARANCE,
  OBSTACLE_HALF_WIDTH,
  PLAYER_HALF_WIDTH,
  TRAFFIC_HALF_WIDTH,
} from '../src/game/constants'
import type { GameSnapshot, InputFrame } from '../src/game/contracts'
import { Game } from '../src/game/game'
import { getDifficulty, getLevel } from '../src/game/levels'
import {
  INTRO_SEGMENTS,
  OUTRO_SEGMENTS,
  rampLandingClearanceSegments,
  rampLandingReach,
  SEGMENT_LENGTH,
} from '../src/game/track'
import {
  TRAFFIC_SPAWN_DISTANCE,
  trafficCrossing,
  trafficXAt,
} from '../src/game/traffic'
import { RUN_FIXTURES } from './fixtures/runs'

const fixtures = RUN_FIXTURES.filter(
  ({ difficulty }) => difficulty.id !== 'easy',
)

interface Interval {
  left: number
  right: number
}

/** Measure open road between the actual blocked spans, including the road edges. */
function freeGaps(width: number, blocked: Interval[]): Interval[] {
  const gaps: Interval[] = []
  let cursor = -width
  for (const { left, right } of blocked.sort((a, b) => a.left - b.left)) {
    if (left > cursor) gaps.push({ left: cursor, right: Math.min(left, width) })
    cursor = Math.max(cursor, right)
    if (cursor >= width) break
  }
  if (cursor < width) gaps.push({ left: cursor, right: width })
  return gaps
}

/** Give the bot time to get into an open gap before the next obstacle or predicted overtake. */
function dodge(s: GameSnapshot): InputFrame {
  if (s.phase !== 'running') return { steer: 0, jump: false }
  const hazards: { time: number; blocked: Interval[] }[] = []
  const horizon = 1.18
  const speed = Math.max(s.speed, 1)
  const start = Math.floor(s.position / SEGMENT_LENGTH) + 1
  const end = Math.min(
    s.track.segments.length - 1,
    Math.floor((s.position + speed * horizon) / SEGMENT_LENGTH),
  )
  for (let i = start; i <= end; i++) {
    const segment = s.track.segments[i]
    if (!segment.obstacles.length) continue
    const blocked = segment.obstacles
      .filter((obstacle) => !obstacle.spent)
      .map((obstacle) => ({
        left: obstacle.x - obstacle.scale * OBSTACLE_HALF_WIDTH,
        right: obstacle.x + obstacle.scale * OBSTACLE_HALF_WIDTH,
      }))
    if (blocked.length)
      hazards.push({ time: (segment.z - s.position) / speed, blocked })
  }
  for (const rider of s.traffic) {
    const closing = speed - rider.speed
    const distance = rider.position - s.position
    if (rider.spent || distance * closing <= 0) continue
    const time = distance / closing
    if (time >= horizon) continue
    // Check the lower part of the jump arc if the rider's pace changes during a pass.
    const descending = s.verticalVelocity < s.level.physics.gravity * time
    const padding = s.airborne ? Math.min(0.13, time * 0.28) : 0
    const approach = Math.min(horizon, time + (descending ? padding : -padding))
    const x = trafficXAt(rider, approach)
    hazards.push({
      time: approach,
      blocked: [
        { left: x - TRAFFIC_HALF_WIDTH, right: x + TRAFFIC_HALF_WIDTH },
      ],
    })
  }
  hazards.sort((a, b) => a.time - b.time)
  // Water walls the hull in at the bank, so only land has a verge to swerve onto.
  const water = s.level.water
  const width = s.level.roadWidth - (water ? PLAYER_HALF_WIDTH : 0)
  const resting = clamp(s.playerX, -width + 32, width - 32)
  if (!hazards.length) {
    return {
      steer: steerTo(resting, s.playerX, s.lateralVelocity),
      jump: false,
    }
  }
  const targets = [resting]
  // A short shoulder swerve can rescue a tight approach, but costs too much for routine passes.
  if (!water && Math.abs(s.playerX) > width * 0.7) {
    targets.push(Math.sign(s.playerX) * (width + 350))
  }
  if (hazards.length) targets.push(-width + 25, width - 25)
  const combined: Interval[] = []
  for (const { blocked } of hazards) {
    combined.push(...blocked)
    for (const obstacles of [blocked, combined]) {
      for (const { left, right } of freeGaps(width, obstacles)) {
        if (right - left < PLAYER_HALF_WIDTH * 2) continue
        const margin = Math.min(PLAYER_HALF_WIDTH + 105, (right - left) / 2)
        for (const x of [(left + right) / 2, left + margin, right - margin]) {
          if (!targets.some((target) => Math.abs(target - x) < 30))
            targets.push(x)
        }
      }
    }
  }
  const physics = s.level.physics
  const authority = 0.5 + clamp(s.speed01, 0, 1) * 0.5
  let best = -Infinity
  let target = resting
  let groundedRisk = Infinity
  let jump = false
  // Project each open gap. Try a jump only if no steering line clears the next contact.
  for (const delay of [Infinity, 0, 0.14, 0.28]) {
    const takeoff = Number.isFinite(delay)
    if (takeoff && (s.airborne || groundedRisk > 0.53)) break
    const verticalSpeed = takeoff ? physics.jumpImpulse : s.verticalVelocity
    for (const goal of targets) {
      let score =
        -Math.abs(goal - resting) * 0.38 -
        (takeoff ? 440 : 0) -
        Math.max(0, Math.abs(goal) - width) * 3
      let x = s.playerX
      let velocity = s.lateralVelocity
      let time = 0
      let unsafe = Infinity
      for (const hazard of hazards) {
        while (time < hazard.time - 1e-9) {
          const dt = Math.min(DT * 2, hazard.time - time)
          const steer = steerTo(goal, x, velocity)
          const flight = takeoff ? Math.max(0, time - delay) : time
          const airborne =
            s.playerY +
              flight * (verticalSpeed - (physics.gravity * (flight + DT)) / 2) >
            0.5
          const accel =
            steer *
            physics.steerRate *
            authority *
            1000 *
            (airborne ? physics.airControl : 1)
          if (accel * velocity < 0) {
            const brake = accel * physics.counterSteer
            const brakingTime = Math.min(dt, Math.abs(velocity / brake))
            velocity += brake * brakingTime + accel * (dt - brakingTime)
          } else {
            velocity += accel * dt
          }
          const row = Math.min(
            end,
            Math.floor((s.position + speed * (time + dt)) / SEGMENT_LENGTH),
          )
          velocity -=
            s.track.segments[row].curve *
            s.speed01 ** 2 *
            physics.centrifugal *
            (airborne ? 24 : 90) *
            dt
          velocity = damp(velocity, 0, physics.grip * (airborne ? 0.55 : 1), dt)
          x += velocity * dt
          time += dt
        }
        let clearance =
          Math.abs(goal) > width
            ? Infinity
            : width + PLAYER_HALF_WIDTH - Math.abs(x)
        for (const { left, right } of hazard.blocked) {
          clearance = Math.min(clearance, Math.max(left - x, x - right))
        }
        const flight = takeoff ? Math.max(0, time - delay) : time
        const height =
          s.playerY +
          flight * (verticalSpeed - (physics.gravity * (flight + DT)) / 2)
        if (height > JUMP_CLEARANCE + 65) continue
        const weight = 1 / (0.24 + hazard.time)
        const safe = clearance - PLAYER_HALF_WIDTH - 22
        if (safe < 0 && unsafe === Infinity) unsafe = time
        score +=
          (safe < 0 ? -1700 + safe * 3 : Math.min(safe, 250) * 0.32) * weight
      }
      score -= Math.max(0, 0.45 - unsafe) * 16000
      if (score > best) {
        target = goal
        best = score
        if (!takeoff) groundedRisk = unsafe
        jump = delay === 0
      }
    }
  }
  return { steer: steerTo(target, s.playerX, s.lateralVelocity), jump }
}

/** Drive toward a lane center and counter-steer before overshooting it. */
function steerTo(target: number, x: number, velocity: number): number {
  return clamp((target - x - velocity * 0.13) / 235, -1, 1)
}

/** Check moving riders against obstacle planes, ramp landing corridors and the outro, independently of the planner. */
function corridorViolation(
  s: GameSnapshot,
  rampLandings: ReadonlyMap<number, Interval>,
  minimum: number,
): string | null {
  const width = s.level.roadWidth
  const outro = s.track.totalLength - OUTRO_SEGMENTS * SEGMENT_LENGTH
  for (let i = 0; i < s.traffic.length; i++) {
    const rider = s.traffic[i]
    const ahead = s.traffic[i - 1]
    if (ahead && ahead.position - rider.position < 1200)
      return 'riders are side by side'
    if (rider.position < INTRO_SEGMENTS * SEGMENT_LENGTH)
      return 'traffic entered the intro'
    const landing = rampLandings.get(
      Math.floor(rider.position / SEGMENT_LENGTH),
    )
    if (
      landing &&
      rider.x + TRAFFIC_HALF_WIDTH > landing.left &&
      rider.x - TRAFFIC_HALF_WIDTH < landing.right
    ) {
      return `rider ${rider.id} entered a ramp landing corridor`
    }
    if (
      rider.position >= outro &&
      Math.abs(rider.x) - TRAFFIC_HALF_WIDTH < width / 2
    ) {
      return `rider ${rider.id} entered the middle of the outro`
    }
    const minRow = Math.max(
      0,
      Math.ceil((rider.position - 500) / SEGMENT_LENGTH),
    )
    const maxRow = Math.min(
      s.track.segments.length - 1,
      Math.floor((rider.position + 500) / SEGMENT_LENGTH),
    )
    for (let row = minRow; row <= maxRow; row++) {
      const segment = s.track.segments[row]
      const riderSpan = {
        left: rider.x - TRAFFIC_HALF_WIDTH,
        right: rider.x + TRAFFIC_HALF_WIDTH,
      }
      const blocked = [riderSpan]
      for (const obstacle of segment.obstacles) {
        const obstacleSpan = {
          left: obstacle.x - obstacle.scale * OBSTACLE_HALF_WIDTH,
          right: obstacle.x + obstacle.scale * OBSTACLE_HALF_WIDTH,
        }
        if (
          riderSpan.left < obstacleSpan.right &&
          riderSpan.right > obstacleSpan.left
        ) {
          return `rider ${rider.id} overlaps an obstacle at segment ${row}`
        }
        blocked.push(obstacleSpan)
      }
      if (
        !freeGaps(width, blocked).some(
          ({ left, right }) => right - left >= minimum,
        )
      ) {
        return `rider ${rider.id} closes the gap at segment ${row}`
      }
    }
  }
  return null
}

/** Run each course with the same bot and record both completion and the road invariant. */
function drive({ level, difficulty, seed }: (typeof fixtures)[number]) {
  const game = new Game(level, difficulty, seed)
  const label = `${level.id}/${difficulty.id}/${seed}`
  // A launched player who counter-steers at once always lands inside this corridor.
  const ramps = new Map<number, Interval>()
  const clearance = rampLandingClearanceSegments(level, difficulty)
  const reach = rampLandingReach(level) + PLAYER_HALF_WIDTH
  for (const { index, ramp } of game.currentSnapshot.track.segments) {
    if (!ramp) continue
    const corridor = {
      left: ramp.x - ramp.width - reach,
      right: ramp.x + ramp.width + reach,
    }
    for (let i = index; i < index + clearance; i++) ramps.set(i, corridor)
  }
  const segments = game.currentSnapshot.track.segments
  let violation: string | null = null
  let offSurface = 0
  let overtakes = 0
  const crashes: string[] = []
  for (let tick = 0; tick < 10000; tick++) {
    const before = game.currentSnapshot
    if (before.phase === 'finished' || before.phase === 'failed') break
    const input = dodge(before)
    const events = game.update(DT, input)
    const s = game.currentSnapshot
    if (
      events.some((event) => event.type === 'sound' && event.sound === 'crash')
    ) {
      const contact = s.traffic.find(
        (rider) =>
          rider.spent &&
          before.traffic.some((other) => rider.id === other.id && !other.spent),
      )
      crashes.push(
        `${Math.floor(s.position / SEGMENT_LENGTH)}:${contact ? 'traffic' : 'static'}:y${Math.round(before.playerY)}`,
      )
    }
    violation ??= corridorViolation(
      s,
      ramps,
      Math.max(difficulty.minGap, 2 * PLAYER_HALF_WIDTH + 60),
    )
    for (const rider of s.traffic) {
      const row = Math.floor(rider.position / SEGMENT_LENGTH)
      const segment = segments[Math.min(row, segments.length - 1)]
      if (Math.abs(rider.x) + TRAFFIC_HALF_WIDTH > segment.width) offSurface++
      if (rider.position > s.position) continue
      const previous = before.traffic.find((other) => other.id === rider.id)
      if (previous && previous.position > before.position) overtakes++
    }
  }
  return {
    label,
    phase: game.currentPhase,
    violation,
    offSurface,
    overtakes,
    crashes,
  }
}

/** Record the first few seconds of motion, including first appearances and signals. */
function sampleTraffic(seed: number, difficultyId: 'easy' | 'medium' | 'hard') {
  const level = getLevel('snowboard')
  const difficulty = getDifficulty(difficultyId)
  const game = new Game(level, difficulty, seed)
  const spawned = []
  const signals = []
  const frames = []
  let visibleSpawns = 0
  let unannouncedMoves = 0
  for (let tick = 0; tick < 970; tick++) {
    const before = game.currentSnapshot
    game.update(DT, dodge(before))
    if (tick % 60 === 0) frames.push(game.currentSnapshot.traffic)
    for (const rider of game.currentSnapshot.traffic) {
      const previous = before.traffic.find((other) => other.id === rider.id)
      if (!previous) {
        spawned.push(rider)
        if (
          rider.position - game.currentSnapshot.position <
          TRAFFIC_SPAWN_DISTANCE
        )
          visibleSpawns++
      } else {
        if (rider.turn && !previous.turn) signals.push(rider.turn)
        if (
          rider.x !== previous.x &&
          (!previous.turn ||
            previous.turn.elapsed + DT < previous.turn.tell ||
            previous.steer * (previous.turn.to - previous.turn.from) <= 0)
        ) {
          unannouncedMoves++
        }
      }
    }
  }
  return { spawned, signals, frames, visibleSpawns, unannouncedMoves }
}

describe('traffic', () => {
  it('replays the same spawn and weave schedule for a seed', () => {
    const first = sampleTraffic(42, 'hard')
    expect(first.signals.length).toBeGreaterThan(0)
    expect(sampleTraffic(42, 'hard')).toEqual(first)
    expect(sampleTraffic(43, 'hard')).not.toEqual(first)
    expect(sampleTraffic(42, 'easy').spawned).toEqual([])
  })

  it('spawns further than the draw distance, with a tell before the first lateral movement', () => {
    for (const mode of ['medium', 'hard'] as const) {
      const run = sampleTraffic(42, mode)
      const config = getDifficulty(mode).traffic
      expect(run.signals.length).toBeGreaterThan(0)
      expect(
        run.signals.every((turn) => turn.tell === config?.tellSeconds),
      ).toBe(true)
      expect(run.visibleSpawns).toBe(0)
      expect(run.unannouncedMoves).toBe(0)
    }
  })

  it('sends faster and denser traffic on Hard', () => {
    const medium = sampleTraffic(42, 'medium').spawned
    const hard = sampleTraffic(42, 'hard').spawned
    expect(hard.length).toBeGreaterThan(medium.length)
    expect(Math.min(...hard.map((rider) => rider.speed))).toBeGreaterThan(
      Math.max(...medium.map((rider) => rider.speed)),
    )
  })

  it('finds the exact relative crossing fraction in either direction', () => {
    expect(trafficCrossing(40, -120)).toBe(0.25)
    expect(trafficCrossing(-40, 120)).toBe(0.25)
    expect(trafficCrossing(40, 20)).toBeNull()
    expect(trafficCrossing(0, -120)).toBeNull()
  })
})

describe('traffic on the full course', () => {
  let runs: ReturnType<typeof drive>[]
  beforeAll(() => {
    runs = fixtures.map(drive)
  }, 30000)

  it('keeps every rider fully on the surface at every tick', () => {
    expect(runs.filter((run) => run.offSurface)).toEqual([])
  })

  it('leaves the required lateral corridor through every Medium and Hard fixture', () => {
    expect(runs.filter((run) => run.violation)).toEqual([])
  })

  it('lets the dodge bot finish every Medium and Hard fixture with live traffic', () => {
    expect(
      runs.filter((run) => run.phase !== 'finished' || !run.overtakes),
    ).toEqual([])
  })
})
