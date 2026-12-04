import { clamp } from '../core/math'
import { PLAYER_HALF_WIDTH } from './constants'

export interface SurfaceBoundsResult {
  playerX: number
  lateralV: number
  /** The player's centre is beyond the prepared surface (land only). */
  offSurface: boolean
  /** Sideways speed of a Medium or Hard bank strike this tick, otherwise 0. */
  bankImpact: number
}

/**
 * Keeps the player on the course. Land levels have Easy's soft wall at the edge,
 * or a free verge up to an outer boundary on other difficulties. Water levels
 * wall the hull in at the bank on every difficulty: Easy's soft wall, or a small
 * bounce that reports its impact so the game can scrub speed.
 */
export function applySurfaceBounds(
  playerX: number,
  lateralV: number,
  edge: number,
  unlosable: boolean,
  water: boolean,
): SurfaceBoundsResult {
  const wall = water ? edge - PLAYER_HALF_WIDTH : edge
  const offSurface = Math.abs(playerX) > edge
  if (Math.abs(playerX) <= wall) {
    return { playerX, lateralV, offSurface, bankImpact: 0 }
  }

  if (unlosable || water) {
    return {
      playerX: clamp(playerX, -wall, wall),
      lateralV: unlosable ? lateralV * 0.3 : lateralV * -0.25,
      offSurface,
      bankImpact: unlosable ? 0 : Math.abs(lateralV),
    }
  }

  const hardEdge = edge * 1.9
  if (Math.abs(playerX) <= hardEdge) {
    return { playerX, lateralV, offSurface, bankImpact: 0 }
  }
  return {
    playerX: clamp(playerX, -hardEdge, hardEdge),
    lateralV: lateralV * -0.2,
    offSurface,
    bankImpact: 0,
  }
}
