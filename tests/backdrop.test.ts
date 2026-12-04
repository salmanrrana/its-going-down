import { Box3, Mesh } from 'three'
import { describe, expect, it } from 'vitest'
import { LEVELS } from '../src/game/levels'
import { Backdrop } from '../src/rendering/backdrop'

describe('location backdrops', () => {
  it.each(LEVELS)(
    '$id stays behind the course and within both geometry budgets',
    (level) => {
      for (const tier of ['desktop', 'mobile'] as const) {
        const backdrop = new Backdrop(level, tier)
        let triangles = 0
        for (const mesh of backdrop.root.children) {
          if (!(mesh instanceof Mesh))
            throw new Error('Expected a merged backdrop layer')
          const geometry = mesh.geometry
          const positions = geometry.getAttribute('position')
          const colors = geometry.getAttribute('color')
          expect(positions.count).toBeGreaterThan(0)
          expect(positions.array.every(Number.isFinite)).toBe(true)
          expect(colors.array.every(Number.isFinite)).toBe(true)
          expect(colors.count).toBe(positions.count)
          triangles += (geometry.index?.count ?? positions.count) / 3
        }
        backdrop.update(7, 30)
        expect(
          new Box3().setFromObject(backdrop.root).max.z,
        ).toBeLessThanOrEqual(-300)
        expect(triangles).toBeLessThan(tier === 'mobile' ? 12000 : 25000)
        backdrop.dispose()
      }
    },
  )
})
