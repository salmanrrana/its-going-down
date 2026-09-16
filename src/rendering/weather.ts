import * as THREE from 'three'
import type { LevelDef } from '../game/types'
import type { RenderQuality } from './quality'

interface SnowUniforms {
  [key: string]: THREE.IUniform<number>
  uTime: { value: number }
  uTravel: { value: number }
  uFocusX: { value: number }
  uPixelRatio: { value: number }
  uMotionScale: { value: number }
}

function randomSource(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

/** Bounded GPU snowfall; time comes from simulation so pausing freezes it. */
export class WeatherSystem {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  private readonly uniforms: SnowUniforms
  private readonly fullCount: number
  private readonly reducedCount: number

  constructor(quality: RenderQuality, reducedMotion: boolean) {
    this.fullCount = quality.snowflakeCount
    this.reducedCount = quality.reducedSnowflakeCount
    const count = this.fullCount
    const positions = new Float32Array(count * 3)
    const sizes = new Float32Array(count)
    const speeds = new Float32Array(count)
    const phases = new Float32Array(count)
    const random = randomSource(0x5f3759df)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (random() - 0.5) * 100
      positions[i * 3 + 1] = random() * 50 - 6
      positions[i * 3 + 2] = random() * 180 - 150
      sizes[i] = 0.65 + random() * 1.35
      speeds[i] = 0.72 + random() * 1.45
      phases[i] = random() * Math.PI * 2
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))

    this.uniforms = {
      uTime: { value: 0 },
      uTravel: { value: 0 },
      uFocusX: { value: 0 },
      uPixelRatio: { value: 1 },
      uMotionScale: { value: reducedMotion ? 0.35 : 1 },
    }
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uTravel;
        uniform float uFocusX;
        uniform float uPixelRatio;
        uniform float uMotionScale;
        attribute float aSize;
        attribute float aSpeed;
        attribute float aPhase;
        varying float vDepthFade;

        void main() {
          vec3 p = position;
          p.x += uFocusX + sin(uTime * 0.55 * aSpeed + aPhase) * 2.4 * uMotionScale;
          p.y = mod(p.y - uTime * (5.0 + aSpeed * 4.8) * uMotionScale + 8.0, 50.0) - 6.0;
          p.z = mod(p.z + uTravel * 0.72 + 150.0, 180.0) - 150.0;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * uPixelRatio * 72.0 / max(8.0, -mvPosition.z), 1.8, 8.5);
          vDepthFade = 1.0 - smoothstep(35.0, 165.0, -mvPosition.z);
        }
      `,
      fragmentShader: `
        varying float vDepthFade;
        void main() {
          float distanceToCenter = length(gl_PointCoord - vec2(0.5));
          float alpha = 1.0 - smoothstep(0.28, 0.5, distanceToCenter);
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(vec3(0.94, 0.975, 1.0), alpha * vDepthFade * 0.78);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      fog: false,
    })
    this.points = new THREE.Points(geometry, material)
    this.points.frustumCulled = false
    this.points.renderOrder = 4
    this.points.geometry.setDrawRange(
      0,
      reducedMotion ? this.reducedCount : this.fullCount,
    )
  }

  configure(level: LevelDef): void {
    this.points.visible = level.id === 'snowboard'
  }

  update(
    time: number,
    travel: number,
    focusX: number,
    pixelRatio: number,
  ): void {
    this.uniforms.uTime.value = time
    this.uniforms.uTravel.value = travel
    this.uniforms.uFocusX.value = focusX
    this.uniforms.uPixelRatio.value = pixelRatio
  }

  dispose(): void {
    this.points.geometry.dispose()
    this.points.material.dispose()
  }
}
