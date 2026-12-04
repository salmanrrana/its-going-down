import { clamp, lerp } from '../core/math'
import { courseRowAt, type CoursePoint } from './course'

export interface CameraPoint {
  x: number
  y: number
  z: number
}

export interface ChaseCameraPose {
  position: CameraPoint
  target: CameraPoint
  minimumHeight: number
}

interface ChaseCameraInput {
  aspect: number
  halfWidth: number
  playerX: number
  playerY: number
  points: readonly CoursePoint[]
}

/** Open the lens gradually on tall phones to keep room on either side of the rider. */
export function chaseFieldOfView(aspect: number): number {
  return clamp((Math.atan(0.37 / aspect) * 360) / Math.PI, 62, 82)
}

/** Read the centreline at a fixed distance so the camera turns continuously between rows. */
function centrelineAt(
  points: readonly CoursePoint[],
  z: number,
  axis: 'x' | 'y',
): number {
  const row = clamp(courseRowAt(points, z), 0, points.length - 1)
  const index = Math.floor(row)
  const a = points[index]
  const b = points[index + 1] ?? a
  return lerp(a[axis], b[axis], row - index)
}

/** Find the lowest eye height with an unobstructed line to the subject. */
function requiredCameraHeight(
  cameraZ: number,
  subject: CameraPoint,
  points: readonly CoursePoint[],
  clearance: number,
): number {
  let height = Number.NEGATIVE_INFINITY
  const span = cameraZ - subject.z
  for (const point of points) {
    if (point.z <= subject.z || point.z >= cameraZ) continue
    const cameraWeight = (point.z - subject.z) / span
    const required =
      (point.y + clearance - subject.y * (1 - cameraWeight)) / cameraWeight
    height = Math.max(height, required)
  }
  return height
}

/** Resolve the gameplay camera in the same rebased coordinates as the course. */
export function getChaseCameraPose({
  aspect,
  halfWidth,
  playerX,
  playerY,
  points,
}: ChaseCameraInput): ChaseCameraPose {
  const portrait = aspect < 1
  const halfAngle = Math.atan(
    aspect * Math.tan((chaseFieldOfView(aspect) * Math.PI) / 360),
  )
  const distance = clamp(
    halfWidth / Math.tan(halfAngle) - 36,
    portrait ? 37 : 24,
    50,
  )
  // Frame farther down-course, but guarantee clearance in the nearer reaction zone.
  const targetZ = portrait ? -54 : -48
  const reactionZ = -30
  const approachZ = -60
  // Keep the eye directly behind the rider and turn it to include the approaching lanes.
  const nearZ = distance - reactionZ
  const farZ = distance - approachZ
  const nearX = centrelineAt(points, reactionZ, 'x') - playerX
  const farX = centrelineAt(points, approachZ, 'x') - playerX
  const leftAngle = Math.min(
    0,
    Math.atan2(farX - halfWidth, farZ),
    Math.atan2(
      nearX + clamp(playerX - halfWidth * 0.65, -halfWidth, halfWidth),
      nearZ,
    ),
  )
  const rightAngle = Math.max(
    0,
    Math.atan2(farX + halfWidth, farZ),
    Math.atan2(
      nearX + clamp(playerX + halfWidth * 0.65, -halfWidth, halfWidth),
      nearZ,
    ),
  )
  const aim = clamp(
    (leftAngle + rightAngle) / 2,
    -halfAngle * 0.78,
    halfAngle * 0.78,
  )
  const rider = { x: playerX, y: playerY + 0.9, z: 0 }
  // Physical hazards are centred on mesh rows, including either side of a crest.
  const hazardRow = points[Math.round(courseRowAt(points, reactionZ))]
  const lowHazard = {
    x: hazardRow.x,
    y: hazardRow.y + 1.8,
    z: hazardRow.z,
  }
  const baseHeight = (portrait ? 17 : 12) + playerY * 0.4
  // Smoothing may spend the extra framing margin, but must never hide the rider or hazard.
  const minimumHeight = Math.max(
    requiredCameraHeight(distance, rider, points, 0.2),
    requiredCameraHeight(distance, lowHazard, points, 0.2),
  )
  const positionY = Math.max(
    minimumHeight,
    Math.min(
      // Limit extra framing height; steep crests may override this to preserve visibility.
      42,
      Math.max(
        baseHeight,
        requiredCameraHeight(distance, rider, points, 0.75),
        requiredCameraHeight(distance, lowHazard, points, 0.7),
      ),
    ),
  )
  const terrainTargetY = clamp(centrelineAt(points, targetZ, 'y') + 2.4, -6, 9)

  return {
    minimumHeight,
    position: {
      x: playerX,
      y: positionY,
      z: distance,
    },
    target: {
      x: playerX + Math.tan(aim) * (distance - targetZ),
      y: terrainTargetY + playerY * 0.12,
      z: targetZ,
    },
  }
}

/** Rise quickly enough to preserve sightlines, then settle without a hard drop. */
export function smoothCameraHeight(
  current: number,
  desired: number,
  delta: number,
  minimumHeight: number,
): number {
  const response = desired > current ? 14 : 5
  const blend = 1 - Math.exp(-delta * response)
  return Math.max(minimumHeight, current + (desired - current) * blend)
}

/** Smallest vertical gap between a sightline and the sampled centre course. */
export function terrainSightlineClearance(
  camera: CameraPoint,
  subject: CameraPoint,
  points: readonly CoursePoint[],
): number {
  let clearance = Number.POSITIVE_INFINITY
  const span = subject.z - camera.z
  if (Math.abs(span) < Number.EPSILON) return clearance

  for (const point of points) {
    if (point.z >= camera.z || point.z <= subject.z) continue
    const progress = (point.z - camera.z) / span
    const sightlineY = camera.y + (subject.y - camera.y) * progress
    clearance = Math.min(clearance, sightlineY - point.y)
  }
  return clearance
}
