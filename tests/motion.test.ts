import { describe, expect, it } from 'vitest'
import type { RenderState } from '../src/game/render-state'
import { RiderMotion } from '../src/rendering/rider'

const grounded: RenderState = {
  playerX: 0,
  playerY: 0,
  position: 0,
  speed: 8000,
  speed01: 0.86,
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
}

describe('rendered rider motion', () => {
  it('matches slope and travel direction and settles similarly at all common refresh rates', () => {
    const settle = (fps: number) => {
      const motion = new RiderMotion('car')
      motion.update(grounded, 0, -0.24)
      expect(motion.pitch).toBe(-0.24)
      for (let i = 1; i <= fps / 2; i++) {
        motion.update(
          {
            ...grounded,
            time: i / fps,
            steer: 0.7,
            lateralVelocity: 2100,
            lean: 0.31,
            landingImpact: 0.5,
          },
          1 / fps,
          -0.31,
        )
      }
      expect(motion.heading).toBeLessThan(-0.25)
      expect(motion.pitch).toBeLessThan(-0.31)
      expect(motion.roll).toBeGreaterThan(0.05)
      return [motion.heading, motion.pitch, motion.roll, motion.compression]
    }
    const reference = settle(60)
    for (const fps of [30, 120, 144]) {
      settle(fps).forEach((value, index) =>
        expect(value).toBeCloseTo(reference[index], 3),
      )
    }
  })

  it('eases into a tuck, carries a visual spin through touchdown and rebounds from compression', () => {
    const motion = new RiderMotion('snowboard')
    const airborne = {
      ...grounded,
      airborne: true,
      verticalVelocity: 3200,
      spin: 0.8,
    }
    const dt = 1 / 60
    motion.update(grounded, 0, 0)
    motion.update(airborne, dt, 0)
    expect(motion.air).toBeGreaterThan(0)
    expect(motion.air).toBeLessThan(0.25)
    for (let i = 0; i < 30; i++) motion.update(airborne, dt, 0)
    expect(motion.pitch).toBeGreaterThan(0.2)
    const headingBeforeLanding = motion.heading
    motion.update({ ...grounded, landingImpact: 1 }, dt, -0.15)
    expect(motion.air).toBeGreaterThan(0.75)
    expect(Math.abs(motion.heading - headingBeforeLanding)).toBeLessThan(0.1)
    expect(motion.compression).toBeGreaterThan(0)
    expect(motion.compression).toBeLessThan(0.2)
    let rebound = 0
    for (let i = 1; i <= 48; i++) {
      motion.update(
        { ...grounded, landingImpact: Math.max(0, 1 - i * dt * 3.5) },
        dt,
        -0.15,
      )
      rebound = Math.min(rebound, motion.compression)
    }
    expect(rebound).toBeLessThan(-0.005)
    expect(motion.pitch).toBeCloseTo(-0.15, 3)
    motion.reset()
    motion.update(grounded, 0, 0.16)
    expect(motion.pitch).toBe(0.16)
    expect(motion.heading).toBe(0)
    expect(motion.compression).toBe(0)
  })
})
