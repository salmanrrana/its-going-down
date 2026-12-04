import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { LEVELS, getLevel } from '../src/game/levels'
import { BirdBuffer, planFlocks, sampleFlocks } from '../src/rendering/birds'

describe('render-only bird flights', () => {
  it('replays the same seed and varies timing, path, formation and size across runs', () => {
    const level = getLevel('skateboard')
    const plans = Array.from(
      { length: 24 },
      (_, seed) => planFlocks(seed, level, 0)[0],
    )
    for (const [seed, first] of plans.entries()) {
      expect(first.start).toBeLessThan(3)
      expect(planFlocks(seed, level, 0)[0]).toEqual(first)
      const before = planFlocks(seed, level, 11.9)
      const after = planFlocks(seed, level, 12)
      const a = new BirdBuffer(32)
      const b = new BirdBuffer(32)
      const count = sampleFlocks(before, 12, 14, 14, false, a)
      expect(sampleFlocks(after, 12, 14, 14, false, b)).toBe(count)
      expect(a.birds.slice(0, count)).toEqual(b.birds.slice(0, count))
    }
    expect(new Set(plans.map((f) => f.start)).size).toBe(24)
    expect(new Set(plans.map((f) => f.path)).size).toBe(4)
    expect(new Set(plans.map((f) => f.formation)).size).toBe(4)
    expect(new Set(plans.map((f) => f.members.length)).size).toBeGreaterThan(4)
    expect(new Set(plans.map((f) => f.members[0].size)).size).toBe(24)
  })

  it.each(LEVELS)(
    '$id shows birds in the upper sky within ten seconds and for half of a minute-long run',
    (level) => {
      const camera = new PerspectiveCamera(62, 1.6, 0.5, 1000)
      camera.position.set(0, 14, 24)
      camera.lookAt(0, 2.4, -48)
      camera.updateMatrixWorld()
      const point = new Vector3()
      const out = new BirdBuffer(32)
      for (let seed = 0; seed < 100; seed++) {
        let first = Infinity
        let sightings = 0
        for (let time = 0; time < 60; time += 0.5) {
          const count = sampleFlocks(
            planFlocks(seed, level, time),
            time,
            camera.position.y,
            camera.position.y,
            false,
            out,
          )
          const visible = out.birds.slice(0, count).some((bird) => {
            point
              .set(bird.x, bird.y, bird.z)
              .applyMatrix4(camera.matrixWorldInverse)
            // Ten pixels of potential wingspan at 1280 × 800, clear of the HUD.
            const pixels =
              (400 * camera.projectionMatrix.elements[5] * bird.size) / -point.z
            point.applyMatrix4(camera.projectionMatrix)
            return (
              pixels >= 10 &&
              Math.abs(point.x) < 0.96 &&
              point.y > 0.2 &&
              point.y < 0.88 &&
              Math.abs(point.z) < 1
            )
          })
          if (visible) {
            first = Math.min(first, time)
            sightings++
          }
        }
        expect(first, `seed ${seed}`).toBeLessThanOrEqual(10)
        expect(sightings / 120, `seed ${seed}`).toBeGreaterThanOrEqual(0.5)
      }
    },
  )

  it.each(LEVELS)(
    '$id keeps wings above the live camera eye and stays within the draw budget',
    (level) => {
      let minClearance = Infinity
      let excess = 0
      for (let seed = 0; seed < 24; seed++) {
        const cap = [3, 14, 32][seed % 3]
        const out = new BirdBuffer(cap)
        for (let time = 0; time < 96; time += 0.5) {
          const plan = planFlocks(seed, level, time)
          // Include both sides of a crest while the filtered height still lags.
          for (const [eye, smoothed] of [
            [12, 12],
            [17, 17],
            [42, 12],
            [14, 42],
          ]) {
            for (const reduced of [false, true]) {
              const count = sampleFlocks(
                plan,
                time,
                eye,
                smoothed,
                reduced,
                out,
              )
              excess = Math.max(
                excess,
                count - (reduced ? Math.floor(cap / 2) : cap),
              )
              for (let i = 0; i < count; i++) {
                const bird = out.birds[i]
                if (bird.z < 37) {
                  minClearance = Math.min(
                    minClearance,
                    bird.y - bird.size / 2 - eye,
                  )
                }
              }
            }
          }
        }
      }
      expect(excess).toBe(0)
      expect(Number.isFinite(minClearance)).toBe(true)
      expect(minClearance).toBeGreaterThanOrEqual(3 - 1e-10)
    },
  )
})
