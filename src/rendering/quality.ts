export interface RenderQuality {
  /** Phones and small touch tablets get the 'mobile' tier; heavy effects scale down there. */
  readonly tier: 'desktop' | 'mobile'
  readonly maxPixelRatio: number
  readonly maxFramebufferPixels: number
  readonly shadowMapSize: 1024 | 2048
  readonly snowflakeCount: number
  readonly reducedSnowflakeCount: number
  /** Live spray particles (snow, water, dirt) the renderer may keep at once. */
  readonly sprayParticles: number
  /** Most birds alive across all flocks at once. */
  readonly maxBirds: number
}

/** Keeps the high-detail renderer inside a predictable mobile GPU budget. */
export function detectRenderQuality(): RenderQuality {
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches
  const compactScreen = Math.min(screen.width, screen.height) <= 820
  const mobile = coarsePointer && compactScreen

  return mobile
    ? {
        tier: 'mobile',
        maxPixelRatio: 1.25,
        maxFramebufferPixels: 1_000_000,
        shadowMapSize: 1024,
        snowflakeCount: 260,
        reducedSnowflakeCount: 70,
        sprayParticles: 360,
        maxBirds: 14,
      }
    : {
        tier: 'desktop',
        maxPixelRatio: 1.5,
        maxFramebufferPixels: 2_500_000,
        shadowMapSize: 2048,
        snowflakeCount: 560,
        reducedSnowflakeCount: 100,
        sprayParticles: 900,
        maxBirds: 32,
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
