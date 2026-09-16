import { describe, expect, it } from 'vitest'
import { FIXED_STEP_SECONDS as STEP } from '../src/core/fixed-step'
import { JUMP_CLEARANCE } from '../src/game/constants'
import { Game } from '../src/game/game'
import { getDifficulty, LEVELS } from '../src/game/levels'
import { SEGMENT_LENGTH } from '../src/game/track'
import type { LevelDef } from '../src/game/types'

// Straight, hazard-free approach isolates jump response without bypassing Game.update.
function approach(level: LevelDef): Game {
  const game = new Game(level, { ...getDifficulty('medium'), assist: 0 }, 1337)
  for (const segment of game.currentSnapshot.track.segments) {
    segment.curve = 0
    segment.y = 0
    segment.ramp = null
    segment.obstacles.length = 0
    segment.coins.length = 0
  }
  for (let tick = 0; tick < 360; tick++) game.update(STEP)
  return game
}

describe('responsive obstacle jumps', () => {
  for (const level of LEVELS) {
    it(`${level.id} lands even the strongest ramp launch within 1.1 seconds`, () => {
      const game = approach(level)
      const state = game.currentSnapshot
      const index = Math.floor(state.position / SEGMENT_LENGTH) + 1
      state.track.segments[index].ramp = { x: 0, width: 1000, power: 2 }
      for (let tick = 0; tick < 10 && !game.currentSnapshot.airborne; tick++)
        game.update(STEP)
      expect(game.currentSnapshot.airborne).toBe(true)
      state.track.segments[index].ramp = null
      let ticks = 1
      while (game.currentSnapshot.airborne && ticks < 120) {
        game.update(STEP)
        ticks++
      }
      expect(ticks * STEP).toBeLessThanOrEqual(1.1)
    })

    it(`${level.id} rises decisively, gives useful clearance, and lands promptly`, () => {
      const game = approach(level)
      let apex = 0
      let clearTime = 0
      let firstClear = 0
      let airTime = 0
      game.update(STEP, { steer: 0, jump: true })
      for (let tick = 1; tick < 120; tick++) {
        const state = game.currentSnapshot
        apex = Math.max(apex, state.playerY)
        if (state.playerY > JUMP_CLEARANCE) {
          clearTime += STEP
          if (!firstClear) firstClear = tick * STEP
        }
        if (!state.airborne) {
          airTime = (tick - 1) * STEP
          break
        }
        game.update(STEP)
      }
      expect(apex, 'a visibly useful jump height').toBeGreaterThanOrEqual(560)
      expect(
        firstClear,
        'time before the board clears a hazard',
      ).toBeLessThanOrEqual(0.18)
      expect(
        clearTime,
        'forgiving obstacle-clearance window',
      ).toBeGreaterThanOrEqual(0.35)
      expect(airTime, 'no floaty hang time').toBeGreaterThan(0.55)
      expect(airTime, 'no floaty hang time').toBeLessThanOrEqual(0.82)
    })

    it(`${level.id} clears hazards approached 0.2–0.5 seconds after takeoff`, () => {
      for (const lead of [0.2, 0.35, 0.5]) {
        const game = approach(level)
        const start = game.currentSnapshot
        const index = Math.ceil(
          (start.position + start.speed * lead) / SEGMENT_LENGTH,
        )
        const segment = start.track.segments[index]
        const obstacle = {
          kind: 'crate' as const,
          x: 0,
          scale: 1,
          spent: false,
        }
        segment.obstacles.push(obstacle)
        game.update(STEP, { steer: 0, jump: true })
        for (let tick = 0; tick < 90 && !obstacle.spent; tick++)
          game.update(STEP)
        expect(obstacle.spent, `obstacle reached with ${lead}s lead`).toBe(true)
        expect(
          game.stats.hits,
          `jump with ${lead}s lead should clear the obstacle`,
        ).toBe(0)
      }
    })
  }
})
