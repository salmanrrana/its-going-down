import type { CoursePoint } from './course'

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
  playerX: number
  playerY: number
  points: readonly CoursePoint[]
}

function closestPoint(points: readonly CoursePoint[], z: number): CoursePoint {
  let closest = points[0]
  for (const point of points) {
    if (Math.abs(point.z - z) < Math.abs(closest.z - z)) closest = point
  }
  return closest
}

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
  playerX,
  playerY,
  points,
}: ChaseCameraInput): ChaseCameraPose {
  const portrait = aspect < 1
  const distance = portrait ? 37 : 24
  // Frame farther down-course, but guarantee clearance in the nearer reaction zone.
  const corridor = closestPoint(points, portrait ? -54 : -48)
  const nearHazardPoint = closestPoint(points, -30)
  const rider = { x: playerX, y: playerY + 0.9, z: 0 }
  const lowHazard = {
    x: nearHazardPoint.x,
    y: nearHazardPoint.y + 1.8,
    z: nearHazardPoint.z,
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
  const terrainTargetY = Math.max(-6, Math.min(9, corridor.y + 2.4))

  return {
    minimumHeight,
    position: {
      x: playerX * 0.72,
      y: positionY,
      z: distance,
    },
    target: {
      x: playerX * 0.32 + corridor.x * 0.68,
      y: terrainTargetY + playerY * 0.12,
      z: corridor.z,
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
