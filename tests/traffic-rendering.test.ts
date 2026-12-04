import { Mesh, Scene } from 'three'
import { describe, expect, it } from 'vitest'
import { Game } from '../src/game/game'
import { getLevel, getDifficulty } from '../src/game/levels'
import type { TrafficSnapshot } from '../src/game/traffic'
import {
  sampleCourse,
  WORLD_SCALE,
  type CoursePoint,
} from '../src/rendering/course'
import { TrafficVisuals } from '../src/rendering/traffic'

/** Start on a flat section so the test can measure the rig's own lead-in and lane position. */
function setup() {
  const level = getLevel('boat')
  const snapshot = new Game(level, getDifficulty('hard'), 4242).currentSnapshot
  const points: CoursePoint[] = []
  sampleCourse(snapshot.track, snapshot.position, points)
  const scene = new Scene()
  const traffic = new TrafficVisuals(scene, false)
  const rider: TrafficSnapshot = {
    id: 3,
    x: 100,
    position: 1000,
    color: 0x13a27c,
    speed: 4000,
    lateralVelocity: 0,
    steer: 0,
    turn: null,
    spent: false,
    fallSeconds: null,
  }
  return { snapshot, points, scene, traffic, rider }
}

describe('traffic rigs', () => {
  it('turns before leaving the lane and interpolates the same rig through an overtake', () => {
    const { snapshot, points, scene, traffic, rider } = setup()
    const before = { ...snapshot, traffic: [rider] }
    const signalled = {
      ...rider,
      turn: { from: 100, to: 600, tell: 0.32, duration: 0.5, elapsed: 0.25 },
    }
    const after = { ...snapshot, traffic: [signalled] }
    const [source] = traffic.render(before, after, snapshot, points, 1, 1 / 60)
    const frame = scene.children.find((child) => child.visible)
    if (!frame) throw Error('The approaching boat must be visible on mobile')
    expect(frame.children[0].rotation.y).toBeLessThan(-0.2)
    expect(source.state.playerX).toBe(rider.x)
    const other = { ...rider, id: 7, x: -2000 }
    const next = {
      ...snapshot,
      traffic: [other, { ...signalled, x: 600, position: 1400 }],
    }
    const sources = traffic.render(after, next, snapshot, points, 0.25, 1 / 144)
    expect(sources[1]).toBe(source)
    expect(source.state.playerX).toBe(225)
    expect(frame.position.z).toBeCloseTo(-1100 * WORLD_SCALE)
    traffic.dispose()
    expect(scene.children).toHaveLength(0)
  })

  it('fades in at the last course rows and restores full coverage well before contact', () => {
    const { snapshot, points, scene, traffic, rider } = setup()
    const far = { ...snapshot, traffic: [{ ...rider, position: 33500 }] }
    traffic.render(far, far, snapshot, points, 1, 0)
    const body = scene.children
      .find((child) => child.visible)
      ?.getObjectByName('vehicle')
    if (!(body instanceof Mesh)) throw Error('Missing visible traffic hull')
    expect(body.material.alphaHash).toBe(true)
    expect(body.material.opacity).toBeGreaterThan(0)
    expect(body.material.opacity).toBeLessThan(0.1)
    expect(body.castShadow).toBe(false)
    const near = { ...snapshot, traffic: [rider] }
    traffic.render(near, near, snapshot, points, 1, 1 / 60)
    expect(body.material.opacity).toBe(1)
    traffic.dispose()
  })
})
