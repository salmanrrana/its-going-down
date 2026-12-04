import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { LEVELS } from '../src/game/levels'
import { PLAYER_HALF_WIDTH } from '../src/game/constants'
import { WORLD_SCALE } from '../src/rendering/course'
import type { RenderState } from '../src/game/render-state'
import { createRiderVisual } from '../src/rendering/rider'

const neutral: RenderState = {
  playerX: 0,
  playerY: 0,
  position: 0,
  speed: 1400,
  speed01: 0.7,
  lateralVelocity: 0,
  verticalVelocity: 0,
  steer: 0,
  carve: 0,
  landingImpact: 0,
  lean: 0,
  spin: 0,
  time: 1,
  hurt: 0,
  shake: 0,
  airborne: false,
}

describe('articulated sport riders', () => {
  it('keeps the banked speedboat inside the player collision width on either turn', () => {
    const rider = createRiderVisual('boat', 0.55)
    const bounds = new THREE.Box3()
    for (const side of [-1, 1]) {
      rider.reset()
      for (let tick = 0; tick < 60; tick++) {
        const motion = rider.update(
          {
            ...neutral,
            speed: 7500,
            time: tick / 60,
            steer: side,
            carve: side,
            lean: side * 0.55,
            lateralVelocity: side * 4800,
          },
          1 / 60,
          0.06,
        )
        rider.root.rotation.set(
          motion.pitch,
          motion.heading,
          motion.roll,
          'YXZ',
        )
        bounds.setFromObject(rider.root, true)
        expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThanOrEqual(
          PLAYER_HALF_WIDTH * WORLD_SCALE,
        )
      }
    }
    rider.dispose()
  })

  it('rests skateboard wheels on the road without burying them', () => {
    const rider = createRiderVisual('skateboard')
    rider.update(neutral)
    rider.root.updateMatrixWorld(true)
    const wheels: THREE.Object3D[] = []
    rider.root.traverse((object) => {
      if (object.name === 'wheel') wheels.push(object)
    })
    expect(wheels).toHaveLength(4)
    for (const wheel of wheels) {
      const bounds = new THREE.Box3().setFromObject(wheel)
      expect(bounds.min.y).toBeCloseTo(0, 5)
      expect(bounds.max.y).toBeGreaterThan(0.3)
    }
    rider.dispose()
  })

  for (const level of LEVELS) {
    it(`${level.id} has bounded, finite poses and disposes every owned GPU resource`, () => {
      const rider = createRiderVisual(level.id)
      const geometries = new Set<THREE.BufferGeometry>()
      const materials = new Set<THREE.Material>()
      let meshCount = 0
      rider.root.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          meshCount++
          geometries.add(object.geometry)
          const owned = Array.isArray(object.material)
            ? object.material
            : [object.material]
          owned.forEach((material) => materials.add(material))
          expect(object.castShadow).toBe(true)
        }
      })
      expect(meshCount).toBeLessThan(80)
      const rootPosition = rider.root.position.set(5, 3, 2).clone()
      const rootRotation = rider.root.rotation.set(0.1, 0.5, -0.1).clone()
      for (const pose of [
        neutral,
        { ...neutral, carve: 1, steer: 1 },
        { ...neutral, carve: -1, steer: -1 },
        { ...neutral, airborne: true, verticalVelocity: 100 },
        { ...neutral, landingImpact: 1 },
      ]) {
        rider.update(pose)
        rider.root.updateMatrixWorld(true)
        rider.root.traverse((object) => {
          expect(object.matrixWorld.elements.every(Number.isFinite)).toBe(true)
        })
        expect(rider.root.position.equals(rootPosition)).toBe(true)
        expect(rider.root.rotation.equals(rootRotation)).toBe(true)
      }
      let disposedGeometry = 0
      let disposedMaterial = 0
      geometries.forEach((geometry) =>
        geometry.addEventListener('dispose', () => disposedGeometry++),
      )
      materials.forEach((material) =>
        material.addEventListener('dispose', () => disposedMaterial++),
      )
      rider.dispose()
      expect(disposedGeometry).toBe(geometries.size)
      expect(disposedMaterial).toBe(materials.size)
    })
  }

  it('keeps the snowboard downhill, the gaze forward, and boots planted while knees compress', () => {
    const rider = createRiderVisual('snowboard')
    rider.update(neutral)
    rider.root.updateMatrixWorld(true)
    const board = rider.root.getObjectByName('board')
    const head = rider.root.getObjectByName('head')
    const torso = rider.root.getObjectByName('torso')
    const boot = rider.root.getObjectByName('front-boot')
    const knee = rider.root.getObjectByName('-1-knee')
    expect(board).toBeDefined()
    expect(head).toBeDefined()
    expect(torso).toBeDefined()
    expect(boot).toBeDefined()
    expect(knee).toBeDefined()
    if (!board || !head || !torso || !boot || !knee)
      throw new Error('Missing rider anatomy')
    const size = new THREE.Box3()
      .setFromObject(board)
      .getSize(new THREE.Vector3())
    expect(size.z).toBeGreaterThan(size.x * 3)
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      head.getWorldQuaternion(new THREE.Quaternion()),
    )
    expect(forward.z).toBeLessThan(-0.95)
    expect(torso.rotation.y).toBeGreaterThan(1)
    const planted = boot.getWorldPosition(new THREE.Vector3())
    const standingKneeY = knee.position.y
    for (let frame = 0; frame < 6; frame++) {
      rider.update({ ...neutral, landingImpact: 1 - (frame * 3.5) / 60 })
    }
    rider.root.updateMatrixWorld(true)
    expect(
      boot.getWorldPosition(new THREE.Vector3()).distanceTo(planted),
    ).toBeLessThan(0.001)
    expect(knee.position.y).toBeLessThan(standingKneeY - 0.2)
    rider.dispose()
  })

  it('rollerblades alternate their push and stop pushing in the air', () => {
    const rider = createRiderVisual('rollerblade')
    const left = rider.root.getObjectByName('front-boot')
    const right = rider.root.getObjectByName('back-boot')
    if (!left || !right) throw new Error('Missing skates')
    rider.update({ ...neutral, time: 0.2, speed01: 1 })
    const groundedLeft = left.position.x
    const groundedRight = right.position.x
    rider.update({ ...neutral, time: 0.2, speed01: 1, airborne: true })
    expect(Math.abs(groundedLeft) + groundedRight).toBeGreaterThan(
      Math.abs(left.position.x) + right.position.x,
    )
    rider.dispose()
  })

  it('keeps sideways riders’ arms outside their own shoulder instead of crossing the chest', () => {
    for (const sport of ['snowboard', 'skateboard', 'surf'] as const) {
      const rider = createRiderVisual(sport)
      for (const pose of [
        neutral,
        { ...neutral, airborne: true },
        { ...neutral, carve: 1 },
      ]) {
        rider.update(pose)
        for (const side of [-1, 1]) {
          const upperArm = rider.root.getObjectByName(`${side}-upper-arm`)
          const forearm = rider.root.getObjectByName(`${side}-forearm`)
          if (!upperArm || !forearm) throw new Error('Missing arm joints')
          expect(upperArm.position.z * side).toBeLessThan(-0.5)
          expect(forearm.position.z * side).toBeLessThan(-0.9)
          expect(upperArm.scale.y).toBeLessThan(1.1)
        }
      }
      rider.dispose()
    }
  })
})
