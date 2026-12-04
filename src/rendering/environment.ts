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
  private readonly lightTarget = new THREE.Object3D()
  private readonly birds: Birds
  private backdrop?: Backdrop
  // Attract mode wraps its course without resetting the simulation clock.
  private runStart?: number

  constructor(private readonly quality: RenderQuality) {
    this.birds = new Birds(quality)
    this.skyUniforms = {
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

          void main() {
            float heightMix = smoothstep(-0.18, 0.82, vSkyDirection.y);
            vec3 color = mix(uSkyBottom, uSkyTop, heightMix);
            float sunFacing = dot(normalize(vSkyDirection), normalize(uSunDirection));
            float halo = smoothstep(0.91, 0.998, sunFacing);
            float disk = smoothstep(0.9985, 0.99945, sunFacing);
            color = mix(color, uSunGlow, halo * 0.42);
            color = mix(color, uSunColor, disk);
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
    this.sunlight.shadow.normalBias = 0.055
    this.sunlight.shadow.radius = 2.5
    const shadowCamera = this.sunlight.shadow.camera
    shadowCamera.near = 1
    shadowCamera.far = 220
    shadowCamera.left = -52
    shadowCamera.right = 52
    shadowCamera.top = 62
    shadowCamera.bottom = -46

    this.sunlight.target = this.lightTarget
    this.root.add(
      this.sky,
      this.birds.root,
      this.hemisphere,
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
    this.hemisphere.color.set(
      level.id === 'snowboard' ? '#e9f4ff' : level.palette.skyBottom,
    )
    this.hemisphere.groundColor.set(
      level.water ? '#255469' : level.palette.ridgeNear,
    )
    this.sunlight.color.set(level.palette.sun)
    this.sunlight.intensity = level.id === 'skateboard' ? 2.65 : 3.2
  }

  /** Called at the start of every run and attract loop with a fresh render-only seed. */
  startRun(seed: number): void {
    this.runStart = undefined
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
    this.sunlight.position.set(focusX - 48, 88, 34)
    this.lightTarget.position.set(focusX, 0, -48)
    this.lightTarget.updateMatrixWorld()
  }

  dispose(): void {
    this.backdrop?.dispose()
    this.birds.dispose()
    this.sky.geometry.dispose()
    this.sky.material.dispose()
    this.sunlight.dispose()
  }
}
