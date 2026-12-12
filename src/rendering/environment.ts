import * as THREE from 'three'
import type { LevelDef, LevelId } from '../game/types'
import { Backdrop } from './backdrop'
import { Birds } from './birds'
import type { RenderQuality } from './quality'

// Sun positions on the sky plane leave room beside each location's main landmark.
const sunPositions = {
  snowboard: [0.36, 0.4],
  skateboard: [0.28, 0.21],
  rollerblade: [-0.38, 0.39],
  gokart: [0.45, 0.5],
  boat: [-0.23, 0.51],
  surf: [0.28, 0.2],
  car: [-0.39, 0.36],
} satisfies Record<LevelId, [number, number]>

interface SkyUniforms {
  [key: string]: THREE.IUniform
  uNoise: { value: THREE.DataTexture }
  uWind: { value: number }
  uSkyTop: { value: THREE.Color }
  uSkyBottom: { value: THREE.Color }
  uSunColor: { value: THREE.Color }
  uSunGlow: { value: THREE.Color }
  uSunDirection: { value: THREE.Vector3 }
}

function opaqueColor(value: string): string {
  const rgba = /^rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)$/.exec(value)
  return rgba ? `rgb(${rgba[1]},${rgba[2]},${rgba[3]})` : value
}

/**
 * Sky, distant depth layers, and the single shadow-casting sun.
 * The renderer calls `configure` when the level changes, `startRun` whenever a
 * new run (or attract loop) begins, and `update` once per rendered frame.
 */
export class Environment {
  readonly root = new THREE.Group()
  readonly sunlight = new THREE.DirectionalLight('#fff3dd', 3.2)

  private readonly sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private readonly skyUniforms: SkyUniforms
  private readonly hemisphere = new THREE.HemisphereLight(
    '#dbeaff',
    '#526174',
    1.75,
  )
  private readonly bounce = new THREE.DirectionalLight('#fff2dc', 0.83)
  private readonly lightTarget = new THREE.Object3D()
  private readonly birds: Birds
  private backdrop?: Backdrop
  // Attract mode wraps its course without resetting the simulation clock.
  private runStart?: number

  private windOffset = 0

  constructor(
    private readonly quality: RenderQuality,
    noise: THREE.DataTexture,
  ) {
    this.birds = new Birds(quality)
    this.skyUniforms = {
      uNoise: { value: noise },
      uWind: { value: 0 },
      uSkyTop: { value: new THREE.Color('#27467e') },
      uSkyBottom: { value: new THREE.Color('#a6d4f1') },
      uSunColor: { value: new THREE.Color('#fff5d8') },
      uSunGlow: { value: new THREE.Color('#ffd49b') },
      uSunDirection: { value: new THREE.Vector3(0.3, 0.38, -0.88).normalize() },
    }
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(720, 32, 18),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: `
          varying vec3 vSkyDirection;
          void main() {
            vSkyDirection = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSkyTop;
          uniform vec3 uSkyBottom;
          uniform vec3 uSunColor;
          uniform vec3 uSunGlow;
          uniform vec3 uSunDirection;
          varying vec3 vSkyDirection;

          uniform sampler2D uNoise;
          uniform float uWind;

          // Project a thin cloud layer above the horizon. Wind is in simulation time.
          float cloudNoise(vec2 p) {
            return texture2D(uNoise, p / 256.0).r;
          }

          void main() {
            vec3 ray = normalize(vSkyDirection);
            float elevation = smoothstep(-0.02, 0.57, ray.y);
            vec3 color = mix(uSkyBottom, uSkyTop, pow(elevation, 0.55));
            float sunDist = length(ray - uSunDirection);
            vec2 p = ray.xz * 2.2 / max(0.07, ray.y) + vec2(uWind, 0.);
            float n = cloudNoise(p) * 0.5 + cloudNoise(p * 2.13) * 0.25
              + cloudNoise(p * 4.33) * 0.14 + cloudNoise(p * 9.15) * 0.075
              + cloudNoise(p * 19.5) * 0.035;
            float cloud = smoothstep(0.535, 0.76, n) * smoothstep(0.04, 0.22, ray.y);
            vec3 shade = mix(uSunColor * 1.25, uSkyBottom * 0.69, smoothstep(0.59, 0.86, n));
            color = mix(color, shade, cloud * 0.85);
            color += uSunGlow * (0.13 * exp(-sunDist * 3.5) + 0.012 / (0.009 + sunDist * sunDist));
            color += uSunColor * 5.0 * (1.0 - smoothstep(0.020, 0.023, sunDist));
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    )
    this.sky.renderOrder = -100
    this.sky.frustumCulled = false

    this.sunlight.castShadow = true
    this.sunlight.shadow.mapSize.set(
      quality.shadowMapSize,
      quality.shadowMapSize,
    )
    this.sunlight.shadow.bias = -0.00035
    this.sunlight.shadow.normalBias = 0.035
    this.sunlight.shadow.radius = 1.6
    const shadowCamera = this.sunlight.shadow.camera
    shadowCamera.near = 1
    shadowCamera.far = 260
    shadowCamera.left = -52
    shadowCamera.right = 52
    shadowCamera.top = 62
    shadowCamera.bottom = -46

    this.bounce.position.set(-0.45, 0.35, 1)
    this.sunlight.target = this.lightTarget
    this.root.add(
      this.sky,
      this.birds.root,
      this.hemisphere,
      this.bounce,
      this.sunlight,
      this.lightTarget,
    )
  }

  configure(level: LevelDef): void {
    this.backdrop?.dispose()
    this.backdrop = new Backdrop(level, this.quality.tier)
    this.root.add(this.backdrop.root)
    this.birds.configure(level)
    this.skyUniforms.uSkyTop.value.set(level.palette.skyTop)
    this.skyUniforms.uSkyBottom.value.set(level.palette.skyBottom)
    const [sunX, sunY] = sunPositions[level.id]
    this.skyUniforms.uSunDirection.value.set(sunX, sunY, -1).normalize()
    this.skyUniforms.uSunColor.value.set(level.palette.sun)
    this.skyUniforms.uSunGlow.value.set(opaqueColor(level.palette.sunGlow))
    this.hemisphere.color.set(level.id === 'snowboard' ? '#accfff' : '#c2dbff')
    this.hemisphere.groundColor.set(
      level.id === 'snowboard'
        ? '#bed5ea'
        : level.water
          ? '#508488'
          : '#b99880',
    )
    this.sunlight.color.set(level.palette.sun)
    this.hemisphere.intensity = level.id === 'snowboard' ? 1.65 : 1.45
    this.sunlight.intensity = level.id === 'skateboard' ? 3.8 : 3.45
  }

  /** Called at the start of every run and attract loop with a fresh render-only seed. */
  startRun(seed: number): void {
    this.runStart = undefined
    this.windOffset = (seed % 25600) / 100
    this.backdrop?.startRun(seed)
    this.birds.startRun(seed)
  }

  /**
   * `focusX` is the camera's lateral focus in world units; `time` is simulation
   * seconds, so anything driven by it freezes while the game is paused.
   */
  update(camera: THREE.Camera, focusX: number, time: number): void {
    this.sky.position.copy(camera.position)
    this.runStart ??= time
    const elapsed = Math.max(0, time - this.runStart)
    this.backdrop?.update(focusX, elapsed)
    this.birds.update(elapsed, focusX, camera.position.y)
    this.skyUniforms.uWind.value = this.windOffset + elapsed * 0.045
    const sun = this.skyUniforms.uSunDirection.value
    // Raise the key slightly above the visible disk to keep long shadows readable.
    this.lightTarget.position.set(focusX, 0, -35)
    this.sunlight.position
      .copy(this.lightTarget.position)
      .addScaledVector(sun, 104)
    this.sunlight.position.y += 42
    this.lightTarget.updateMatrixWorld()
  }

  dispose(): void {
    this.backdrop?.dispose()
    this.birds.dispose()
    this.sky.geometry.dispose()
    this.sky.material.dispose()
    this.sunlight.dispose()
    this.bounce.dispose()
  }
}
