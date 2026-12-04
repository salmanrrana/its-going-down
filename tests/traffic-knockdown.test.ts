import { expect, it } from 'vitest'
import { FIXED_STEP_SECONDS as DT } from '../src/core/fixed-step'
import { Game } from '../src/game/game'
import { getDifficulty, getLevel } from '../src/game/levels'
import { generateTrack } from '../src/game/track'
import { Traffic } from '../src/game/traffic'

const level = getLevel('snowboard')
const difficulty = getDifficulty('medium')

it.each([
  { seed: 0, seek: false },
  { seed: 12, seek: true },
])(
  'slows the player once without injury on NPC contact (seed $seed, seek $seek)',
  ({ seed, seek }) => {
    const game = new Game(level, difficulty, seed)
    let lives = difficulty.lives
    let crashTick = -Infinity
    for (let tick = 0; tick < 3000; tick++) {
      const before = game.currentSnapshot
      const hits = game.stats.hits
      const previousLives = lives
      const target = before.traffic
        .filter((r) => !r.spent && r.position > before.position)
        .at(-1)
      const steer = seek
        ? Math.max(
            -1,
            Math.min(
              1,
              ((target?.x ?? 0) -
                before.playerX -
                before.lateralVelocity * 0.13) /
                235,
            ),
          )
        : 0
      const events = game.update(DT, { steer, jump: false })
      for (const event of events) {
        if (event.type === 'hud-changed') lives = event.hud.lives
      }
      if (events.some((e) => e.type === 'sound' && e.sound === 'crash')) {
        expect(game.stats.hits).toBe(hits + 1)
        expect(lives).toBe(previousLives - 1)
        crashTick = tick
      }
      const after = game.currentSnapshot
      const fallen = after.traffic.find((r) => r.fallSeconds === 0)
      if (
        !fallen ||
        (seek && (tick === crashTick || (tick - crashTick) * DT >= 1.4))
      )
        continue
      expect(
        before.traffic.find((r) => r.id === fallen.id)?.fallSeconds,
      ).toBeNull()
      expect(fallen.spent).toBe(true)
      expect(after.phase).toBe('running')
      expect(game.stats.hits).toBe(hits)
      expect(lives).toBe(previousLives)
      expect(events.some((e) => e.type === 'run-ended')).toBe(false)
      expect(events).not.toContainEqual({ type: 'sound', sound: 'crash' })
      expect(after.speed / before.speed).toBeCloseTo(0.7, 1)
      for (let frame = 0; frame < 6; frame++) {
        const speed = game.currentSnapshot.speed
        game.update(DT)
        expect(game.currentSnapshot.speed).toBeGreaterThan(speed * 0.95)
        expect(
          game.currentSnapshot.traffic.find((r) => r.id === fallen.id)
            ?.fallSeconds,
        ).toBeCloseTo((frame + 1) * DT)
      }
      return
    }
    throw new Error('Expected a ground bump during the selected run')
  },
)

it('keeps a fallen rider stopped while an upright follower passes', () => {
  const track = generateTrack(level, difficulty, 0)
  if (!difficulty.traffic) throw new Error('Medium should have traffic')
  const traffic = new Traffic(track, level, difficulty, difficulty.traffic, 0)
  const player = { position: 0, x: 0, lateralVelocity: 0 }
  for (let tick = 0; tick < 1000 && traffic.active.length < 2; tick++) {
    player.position += 100
    traffic.step(DT, player)
  }
  const [leader, follower] = traffic.active
  expect(follower.position).toBeLessThan(leader.position)
  traffic.knockDown(leader.id)
  const initialSpeed = leader.speed
  traffic.step(DT, player)
  expect(leader.speed).toBeLessThan(initialSpeed)
  for (
    let i = 0;
    i < 900 && (leader.speed > 0 || follower.position <= leader.position);
    i++
  )
    traffic.step(DT, player)
  expect(leader.speed).toBe(0)
  expect(follower.position).toBeGreaterThan(leader.position)
  expect(follower.speed).toBeGreaterThan(0)
  const stopped = leader.position
  traffic.knockDown(leader.id)
  traffic.step(DT, player)
  expect(leader.position).toBe(stopped)
  expect(leader.fallSeconds).toBeGreaterThan(DT)
})
