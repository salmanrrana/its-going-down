import { describe, expect, it } from 'vitest'
import { FixedStepClock } from '../src/core/fixed-step'
import { makeRng } from '../src/core/math'
import type { SprayEffect } from '../src/game/contracts'
import { getDifficulty, getLevel } from '../src/game/levels'
import type { RenderState } from '../src/game/render-state'
import { renderMotionDelta } from '../src/game/renderer'
import { generateTrack } from '../src/game/track'
import { WORLD_SCALE } from '../src/rendering/course'
import { SpraySystem } from '../src/rendering/spray'

const moving: RenderState = {
  playerX: 0,
  playerY: 0,
  position: 0,
  speed: 7000,
  speed01: 0.8,
  lateralVelocity: 900,
  verticalVelocity: 0,
  steer: 0.7,
  carve: 0.7,
  landingImpact: 0,
  lean: 0.2,
  spin: 0,
  time: 0,
  hurt: 0,
  shake: 0,
  airborne: false,
}

const level = getLevel('snowboard')
const track = generateTrack(level, getDifficulty('medium'), 1337)

const landing: SprayEffect = {
  type: 'spray',
  kind: 'landing',
  position: 280,
  time: 0,
  count: 1,
  force: 1.4,
  playerX: 125,
  playerY: 0,
  speed: 7000,
  lateralVelocity: 0,
  steer: 0,
}

function createSpray(capacity = 900, surface = level) {
  const spray = new SpraySystem(
    { tier: 'desktop', sprayParticles: capacity },
    makeRng(42),
  )
  spray.configure(surface)
  return spray
}

describe('rendered surface spray', () => {
  it('emits the same number at 30, 60, 120 and 144 Hz and stays within the pool', () => {
    const count = (fps: number, capacity?: number) => {
      const spray = createSpray(capacity)
      spray.render(moving, track, 0, 0, 0, 700)
      for (let i = 1; i <= fps / 6; i++) {
        const time = i / fps
        const s = { ...moving, time, position: time * moving.speed }
        spray.render(s, track, 0, 0, 1 / fps, 700)
      }
      const drawn = spray.points.geometry.drawRange.count
      spray.dispose()
      return drawn
    }
    const normal = count(60)
    expect(normal).toBeGreaterThan(10)
    for (const fps of [30, 120, 144]) expect(count(fps)).toBe(normal)
    expect(count(60, 5)).toBe(5)
  })

  it('keeps burst paths, fade and growth consistent across display rates', () => {
    const sample = (fps: number) => {
      const spray = createSpray()
      const geometry = spray.points.geometry
      const position = geometry.getAttribute('position')
      const appearance = geometry.getAttribute('appearance')
      const state = { ...moving, airborne: true, position: landing.position }
      spray.enqueue(landing)
      spray.render(state, track, 0, 0, 0, 700)
      expect(appearance.getY(0)).toBe(0)
      const firstSize = appearance.getX(0)
      let visibleAlpha = 0
      for (let i = 1; i <= fps / 6; i++) {
        spray.render({ ...state, time: i / fps }, track, 0, 0, 1 / fps, 700)
        visibleAlpha = Math.max(visibleAlpha, appearance.getY(0))
      }
      const result = [
        position.getX(0),
        position.getY(0),
        position.getZ(0),
        appearance.getX(0),
        appearance.getY(0),
      ]
      expect(visibleAlpha).toBeGreaterThan(0.2)
      expect(appearance.getY(0)).toBeLessThan(visibleAlpha)
      expect(appearance.getX(0)).toBeGreaterThan(firstSize)
      for (let i = fps / 6 + 1; i <= fps; i++) {
        spray.render({ ...state, time: i / fps }, track, 0, 0, 1 / fps, 700)
      }
      expect(geometry.drawRange.count).toBe(0)
      spray.dispose()
      return result
    }
    const reference = sample(60)
    for (const fps of [30, 120, 144]) {
      sample(fps).forEach((value, index) =>
        expect(value).toBeCloseTo(reference[index], 3),
      )
    }
  })

  it('emits and ages spray in step with the simulation at 15 and 20 fps', () => {
    const sample = (fps: number) => {
      const spray = createSpray()
      const clock = new FixedStepClock()
      let time = 0
      spray.enqueue({ ...landing, position: 0 })
      spray.render(moving, track, 0, 0, 0, 700)
      for (let i = 0; i < fps / 5; i++) {
        const previousTime = time
        clock.advance(1 / fps, (dt) => {
          time += dt
        })
        spray.render(
          { ...moving, time, position: time * moving.speed },
          track,
          0,
          0,
          renderMotionDelta(time - previousTime),
          700,
        )
      }
      const geometry = spray.points.geometry
      const result = {
        count: geometry.drawRange.count,
        alpha: geometry.getAttribute('appearance').getY(0),
        z: geometry.getAttribute('position').getZ(0),
      }
      spray.dispose()
      return result
    }
    const reference = sample(60)
    for (const fps of [15, 20]) {
      const result = sample(fps)
      expect(result.count).toBe(reference.count)
      expect(result.alpha).toBeCloseTo(reference.alpha, 4)
      expect(result.z).toBeCloseTo(reference.z, 4)
    }
  })

  it('leaves foam on both sides of the boat wake for over a second', () => {
    const boat = getLevel('boat')
    const water = generateTrack(boat, getDifficulty('medium'), 1337)
    const spray = createSpray(900, boat)
    const state = { ...moving, carve: 0, steer: 0, lateralVelocity: 0 }
    const dt = 1 / 60
    const render = (frame: number) => {
      const time = frame * dt
      spray.render(
        { ...state, time, position: time * state.speed, airborne: frame > 1 },
        water,
        0,
        0,
        frame === 0 ? 0 : dt,
        700,
      )
    }
    for (let frame = 0; frame <= 67; frame++) render(frame)
    const geometry = spray.points.geometry
    const position = geometry.getAttribute('position')
    const wake = Array.from({ length: geometry.drawRange.count }, (_, i) =>
      position.getX(i),
    )
    expect(wake.some((x) => x < -1)).toBe(true)
    expect(wake.some((x) => x > 1)).toBe(true)
    for (let frame = 68; frame <= 93; frame++) render(frame)
    expect(geometry.drawRange.count).toBe(0)
    spray.dispose()
  })

  it('waits for the contact tick, then keeps a burst fixed in course space while paused', () => {
    const spray = createSpray()
    const geometry = spray.points.geometry
    const position = geometry.getAttribute('position')
    const appearance = geometry.getAttribute('appearance')
    const state = { ...moving, airborne: true }
    spray.enqueue({ ...landing, time: 0.1 })
    spray.render(state, track, 0, 0, 0, 700)
    spray.render({ ...state, time: 0.08 }, track, 0, 0, 0.04, 700)
    expect(geometry.drawRange.count).toBe(0)
    const contact = { ...state, time: 0.1, position: landing.position }
    spray.render(contact, track, 0, 0, 0.02, 700)
    expect(geometry.drawRange.count).toBe(3)
    expect(
      Math.hypot(
        position.getX(0) - landing.playerX * WORLD_SCALE,
        position.getZ(0),
      ),
    ).toBeCloseTo(1.25, 4)
    const after = { ...contact, time: 0.13, position: contact.position + 70 }
    spray.render(after, track, 0, 0, 0.03, 700)
    const z = position.getZ(0)
    const alpha = appearance.getY(0)
    expect(alpha).toBeGreaterThan(0)
    spray.render({ ...after }, track, 0, 0, 0, 700)
    expect(appearance.getY(0)).toBe(alpha)
    expect(position.getZ(0)).toBe(z)
    spray.reset()
    expect(geometry.drawRange.count).toBe(0)
    spray.dispose()
  })
})
