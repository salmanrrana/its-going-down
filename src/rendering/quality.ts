export interface RenderQuality {
  readonly maxPixelRatio: number
  readonly maxFramebufferPixels: number
  readonly shadowMapSize: 1024 | 2048
  readonly snowflakeCount: number
  readonly reducedSnowflakeCount: number
}

/** Keeps the high-detail renderer inside a predictable mobile GPU budget. */
export function detectRenderQuality(): RenderQuality {
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches
  const compactScreen = Math.min(screen.width, screen.height) <= 820
  const mobile = coarsePointer && compactScreen

  return mobile
    ? {
        maxPixelRatio: 1.25,
        maxFramebufferPixels: 1_000_000,
        shadowMapSize: 1024,
        snowflakeCount: 260,
        reducedSnowflakeCount: 70,
      }
    : {
        maxPixelRatio: 1.5,
        maxFramebufferPixels: 2_500_000,
        shadowMapSize: 2048,
        snowflakeCount: 560,
        reducedSnowflakeCount: 100,
      }
}

export function pixelRatioForViewport(
  quality: RenderQuality,
  width: number,
  height: number,
): number {
  const nativeRatio = window.devicePixelRatio || 1
  const pixelBudgetRatio = Math.sqrt(
    quality.maxFramebufferPixels / Math.max(1, width * height),
  )
  return Math.min(nativeRatio, quality.maxPixelRatio, pixelBudgetRatio)
}
