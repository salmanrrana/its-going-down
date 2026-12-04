import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { getDifficulty, getLevel, LEVELS } from '../src/game/levels'
import { generateTrack, SEGMENT_LENGTH } from '../src/game/track'
import {
  chaseFieldOfView,
  getChaseCameraPose,
  smoothCameraHeight,
  terrainSightlineClearance,
} from '../src/rendering/camera'
import {
  REAR_SEGMENTS,
  sampleCourse,
  WORLD_SCALE,
  type CoursePoint,
} from '../src/rendering/course'

const seeds = [0, 1, 42, 1337, 0x12345678, 0xffffffff] as const

describe('terrain-aware chase camera', () => {
  it('frames the rider at either edge and the hazards reachable on the approach', () => {
    const points: CoursePoint[] = []
    const projected = new THREE.Vector3()
    for (const level of LEVELS) {
      const track = generateTrack(level, getDifficulty('hard'), 4242)
      const width = level.roadWidth * WORLD_SCALE
      for (const aspect of [390 / 844, 16 / 9]) {
        const camera = new THREE.PerspectiveCamera(
          chaseFieldOfView(aspect),
          aspect,
          0.5,
          1000,
        )
        for (let row = 120; row < track.segments.length - 80; row += 35) {
          sampleCourse(track, (row + 0.6) * SEGMENT_LENGTH, points)
          for (const x of [-width + 2, 0, width - 2]) {
            const pose = getChaseCameraPose({
              aspect,
              halfWidth: width,
              playerX: x,
              playerY: 0,
              points,
            })
            camera.position.set(
              pose.position.x,
              pose.position.y,
              pose.position.z,
            )
            camera.lookAt(pose.target.x, pose.target.y, pose.target.z)
            camera.updateMatrixWorld()
            const context = `${level.id}, row ${row}, x ${x}, aspect ${aspect}`
            for (const side of [-1, 1]) {
              projected.set(x + side * 2, 2, 0).project(camera)
              expect(Math.abs(projected.x), context).toBeLessThan(0.97)
              // At 30 world units, cover a change of lane; farther out, show the whole approach.
              for (const [ahead, reach] of [
                [30, width * 0.6],
                [60, width * 2],
              ]) {
                const p =
                  points[
                    REAR_SEGMENTS +
                      Math.round(ahead / (SEGMENT_LENGTH * WORLD_SCALE))
                  ]
                const hazardX = Math.max(
                  -width + 2,
                  Math.min(width - 2, x + side * reach),
                )
                projected.set(p.x + hazardX, p.y + 1, p.z).project(camera)
                expect(Math.abs(projected.x), context).toBeLessThan(0.98)
              }
            }
          }
        }
      }
    }
  })

  it('keeps the rider visible over the skateboard crest around 9% down', () => {
    const level = getLevel('skateboard')
    const track = generateTrack(level, getDifficulty('medium'), 1337)
    const points: CoursePoint[] = []
    let worst = Number.POSITIVE_INFINITY
    let worstPosition = 0

    for (let index = 170; index <= 260; index++) {
      const position = index * SEGMENT_LENGTH
      sampleCourse(track, position, points)
      const camera = getChaseCameraPose({
        halfWidth: track.segments[0].width * WORLD_SCALE,
        aspect: 695 / 880,
        playerX: 0,
        playerY: 0,
        points,
      })
      const clearance = terrainSightlineClearance(
        camera.position,
        { x: 0, y: 0.9, z: 0 },
        points,
      )
      if (clearance < worst) {
        worst = clearance
        worstPosition = position
      }
    }

    expect(
      Number.isFinite(worst),
      'the sightline must cross sampled rear terrain',
    ).toBe(true)
    expect(worst, `position ${worstPosition}`).toBeGreaterThan(0.2)
  })

  it('keeps a low hazard in the forward corridor visible on hilly generated runs', () => {
    const points: CoursePoint[] = []
    let worst = Number.POSITIVE_INFINITY
    let context = ''

    for (const levelId of ['snowboard', 'skateboard'] as const) {
      const level = getLevel(levelId)
      for (const seed of seeds) {
        const track = generateTrack(level, getDifficulty('hard'), seed)
        for (let index = 100; index < track.segments.length - 80; index += 5) {
          sampleCourse(track, index * SEGMENT_LENGTH, points)
          const camera = getChaseCameraPose({
            halfWidth: track.segments[0].width * WORLD_SCALE,
            aspect: 16 / 9,
            playerX: 0,
            playerY: 0,
            points,
          })
          const corridor = points.find((point) => point.z <= -30)
          if (!corridor) continue
          const clearance = terrainSightlineClearance(
            camera.position,
            { x: corridor.x, y: corridor.y + 1.8, z: corridor.z },
            points,
          )
          if (clearance < worst) {
            worst = clearance
            context = `${levelId}/${seed} segment ${index}`
          }
        }
      }
    }

    expect(worst, context).toBeGreaterThan(0.6)
  })

  it('keeps a high ramp jump inside a tall phone frame', () => {
    const track = generateTrack(
      getLevel('skateboard'),
      getDifficulty('medium'),
      1337,
    )
    const points: CoursePoint[] = []
    sampleCourse(track, 233 * SEGMENT_LENGTH, points)
    const playerY = 8.5
    const pose = getChaseCameraPose({
      halfWidth: track.segments[0].width * WORLD_SCALE,
      aspect: 695 / 880,
      playerX: 0,
      playerY,
      points,
    })
    const camera = new THREE.PerspectiveCamera(62, 695 / 880, 0.5, 1000)
    camera.position.set(pose.position.x, pose.position.y, pose.position.z)
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z)
    camera.updateMatrixWorld()

    const boots = new THREE.Vector3(0, playerY + 0.3, 0).project(camera)
    const helmet = new THREE.Vector3(0, playerY + 4.8, 0).project(camera)

    expect(boots.y).toBeGreaterThan(-0.9)
    expect(helmet.y).toBeLessThan(0.9)
  })

  it('raises early enough to keep the rider clear while approaching the reported crest', () => {
    const track = generateTrack(
      getLevel('skateboard'),
      getDifficulty('medium'),
      1337,
    )
    const points: CoursePoint[] = []
    const aspect = 695 / 880
    const delta = 1 / 60
    let position = 170 * SEGMENT_LENGTH
    sampleCourse(track, position, points)
    let camera = getChaseCameraPose({
      halfWidth: track.segments[0].width * WORLD_SCALE,
      aspect,
      playerX: 0,
      playerY: 0,
      points,
    }).position
    let worst = Number.POSITIVE_INFINITY
    let worstPosition = 0

    while (position <= 260 * SEGMENT_LENGTH) {
      position += 8_000 * delta
      sampleCourse(track, position, points)
      const desired = getChaseCameraPose({
        halfWidth: track.segments[0].width * WORLD_SCALE,
        aspect,
        playerX: 0,
        playerY: 0,
        points,
      })
      camera = {
        ...desired.position,
        y: smoothCameraHeight(
          camera.y,
          desired.position.y,
          delta,
          desired.minimumHeight,
        ),
      }
      const clearance = terrainSightlineClearance(
        camera,
        { x: 0, y: 0.9, z: 0 },
        points,
      )
      if (clearance < worst) {
        worst = clearance
        worstPosition = position
      }
    }

    expect(worst, `position ${worstPosition}`).toBeGreaterThan(0)
  })

  it('keeps low hazards visible while the camera rises over a steep crest', () => {
    const level = getLevel('skateboard')
    const track = generateTrack(level, getDifficulty('hard'), 1337)
    const points: CoursePoint[] = []
    const delta = 1 / 60
    for (const aspect of [16 / 9, 695 / 880]) {
      let height = 17
      let worst = Number.POSITIVE_INFINITY
      for (
        let position = 295000;
        position < 310000;
        position += level.physics.topSpeed * delta
      ) {
        sampleCourse(track, position, points)
        const pose = getChaseCameraPose({
          halfWidth: track.segments[0].width * WORLD_SCALE,
          aspect,
          playerX: 0,
          playerY: 0,
          points,
        })
        height = smoothCameraHeight(
          height,
          pose.position.y,
          delta,
          pose.minimumHeight,
        )
        const hazard = points.reduce((closest, point) =>
          Math.abs(point.z + 30) < Math.abs(closest.z + 30) ? point : closest,
        )
        worst = Math.min(
          worst,
          terrainSightlineClearance(
            { ...pose.position, y: height },
            { x: hazard.x, y: hazard.y + 1.8, z: hazard.z },
            points,
          ),
        )
      }
      expect(worst, `aspect ${aspect}`).toBeGreaterThan(0.19)
    }
  })

  it('keeps the rider framed when steep hills require extra camera height', () => {
    const points: CoursePoint[] = []
    let highest = Number.NEGATIVE_INFINITY
    let context = ''

    for (const levelId of ['snowboard', 'skateboard'] as const) {
      const level = getLevel(levelId)
      for (const seed of seeds) {
        const track = generateTrack(level, getDifficulty('hard'), seed)
        for (let index = 100; index < track.segments.length - 80; index += 5) {
          sampleCourse(track, index * SEGMENT_LENGTH, points)
          const pose = getChaseCameraPose({
            halfWidth: track.segments[0].width * WORLD_SCALE,
            aspect: 695 / 880,
            playerX: 0,
            playerY: 0,
            points,
          })
          if (pose.position.y > highest) {
            highest = pose.position.y
            context = `${levelId}/${seed} segment ${index}`
          }
          const camera = new THREE.PerspectiveCamera(62, 695 / 880, 0.5, 1000)
          camera.position.set(pose.position.x, pose.position.y, pose.position.z)
          camera.lookAt(pose.target.x, pose.target.y, pose.target.z)
          camera.updateMatrixWorld()
          const boots = new THREE.Vector3(0, 0.3, 0).project(camera)
          const helmet = new THREE.Vector3(0, 4.8, 0).project(camera)
          expect(
            boots.y,
            `${levelId}/${seed} segment ${index}`,
          ).toBeGreaterThan(-0.95)
          expect(helmet.y, `${levelId}/${seed} segment ${index}`).toBeLessThan(
            0.95,
          )
        }
      }
    }

    expect(highest, context).toBeLessThan(60)
  })
})
