import * as THREE from 'three'
import type { LevelDef } from '../game/types'
import { WORLD_SCALE } from './course'

interface SurfaceShader {
  uniforms: Record<string, { value: number }>
  vertexShader: string
  fragmentShader: string
}

const SURFACE_MODE = {
  snow: 0,
  asphalt: 1,
  earth: 2,
  water: 3,
} as const

/**
 * Lit terrain with procedural micro-detail. Coordinates include course travel,
 * so texture features stay attached to the world while geometry is rebased.
 */
export class SurfaceMaterial {
  readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0,
  })

  private shader: SurfaceShader | null = null
  private time = 0
  private travel = 0
  private mode: number = SURFACE_MODE.earth
  private riverHalfWidth = 0

  constructor() {
    this.material.onBeforeCompile = (shader) => {
      const surfaceShader = shader as SurfaceShader
      surfaceShader.uniforms.uSurfaceTime = { value: this.time }
      surfaceShader.uniforms.uSurfaceTravel = { value: this.travel }
      surfaceShader.uniforms.uSurfaceMode = { value: this.mode }
      surfaceShader.uniforms.uRiverHalfWidth = { value: this.riverHalfWidth }
      surfaceShader.vertexShader = surfaceShader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec2 aSurfaceCoord;
          varying vec2 vSurfaceCoord;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSurfaceCoord = aSurfaceCoord;`,
        )
      surfaceShader.fragmentShader = surfaceShader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uSurfaceTime;
          uniform float uSurfaceTravel;
          uniform float uSurfaceMode;
          uniform float uRiverHalfWidth;
          varying vec2 vSurfaceCoord;

          float surfaceHash(vec2 p) {
            vec3 p3 = fract(vec3(p.xyx) * 0.1031);
            p3 += dot(p3, p3.yzx + 33.33);
            return fract((p3.x + p3.y) * p3.z);
          }

          float surfaceNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(surfaceHash(i), surfaceHash(i + vec2(1.0, 0.0)), f.x),
              mix(surfaceHash(i + vec2(0.0, 1.0)), surfaceHash(i + vec2(1.0)), f.x),
              f.y
            );
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 surfaceUv = vSurfaceCoord;
          float broad = surfaceNoise(surfaceUv * 0.18);
          float grain = surfaceHash(floor(surfaceUv * 4.0));

          bool riverBank = uRiverHalfWidth > 0.0 && abs(surfaceUv.x) > uRiverHalfWidth;
          if (riverBank) {
            diffuseColor.rgb *= 0.94 + broad * 0.09 + (grain - 0.5) * 0.025;
          } else if (uSurfaceMode < 0.5) {
            float corduroy = pow(0.5 + 0.5 * sin(surfaceUv.x * 4.8), 16.0);
            float crystal = smoothstep(0.965, 1.0, grain);
            diffuseColor.rgb *= 0.985 + broad * 0.035 - corduroy * 0.055;
            diffuseColor.rgb += crystal * 0.08;
          } else if (uSurfaceMode < 1.5) {
            float aggregate = (grain - 0.5) * 0.075;
            float worn = surfaceNoise(surfaceUv * vec2(0.08, 0.28));
            diffuseColor.rgb *= 0.96 + worn * 0.07 + aggregate;
          } else if (uSurfaceMode < 2.5) {
            float stones = smoothstep(0.82, 1.0, grain) * 0.07;
            diffuseColor.rgb *= 0.91 + broad * 0.14 + stones;
          } else {
            float waveA = sin(surfaceUv.x * 1.25 + surfaceUv.y * 0.34 + uSurfaceTime * 2.1);
            float waveB = sin(surfaceUv.x * -0.42 + surfaceUv.y * 0.72 + uSurfaceTime * 1.35);
            float shimmer = (waveA + waveB) * 0.035 + pow(max(0.0, waveA), 10.0) * 0.12;
            diffuseColor.rgb *= 0.95 + broad * 0.08 + shimmer;
            if (uRiverHalfWidth > 0.0) {
              float shallows = smoothstep(uRiverHalfWidth - 2.4, uRiverHalfWidth, abs(surfaceUv.x));
              diffuseColor.rgb += shallows * vec3(0.045, 0.095, 0.065);
            }
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          if (uRiverHalfWidth > 0.0 && abs(vSurfaceCoord.x) > uRiverHalfWidth) {
            roughnessFactor = 0.95;
          }`,
        )
      this.shader = surfaceShader
    }
    this.material.customProgramCacheKey = () => 'detailed-surface-v2'
  }

  configure(level: LevelDef): void {
    this.riverHalfWidth =
      level.id === 'boat' ? level.roadWidth * WORLD_SCALE : 0
    if (level.id === 'snowboard') this.mode = SURFACE_MODE.snow
    else if (level.water) this.mode = SURFACE_MODE.water
    else if (level.id === 'car') this.mode = SURFACE_MODE.earth
    else this.mode = SURFACE_MODE.asphalt

    this.material.roughness = level.water
      ? 0.38
      : this.mode === SURFACE_MODE.snow
        ? 0.72
        : 0.9
    this.material.metalness = level.water ? 0.05 : 0
    this.syncUniforms()
  }

  update(time: number, travel: number): void {
    this.time = time
    this.travel = travel
    this.syncUniforms()
  }

  dispose(): void {
    this.material.dispose()
  }

  private syncUniforms(): void {
    if (!this.shader) return
    this.shader.uniforms.uSurfaceTime.value = this.time
    this.shader.uniforms.uSurfaceTravel.value = this.travel
    this.shader.uniforms.uSurfaceMode.value = this.mode
    this.shader.uniforms.uRiverHalfWidth.value = this.riverHalfWidth
  }
}
