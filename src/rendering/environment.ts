import * as THREE from 'three'
import type { LevelDef } from '../game/types'
import type { RenderQuality } from './quality'

interface SkyUniforms {
  [key: string]: THREE.IUniform
  uSkyTop: { value: THREE.Color }
  uSkyBottom: { value: THREE.Color }
  uSunColor: { value: THREE.Color }
  uSunGlow: { value: THREE.Color }
  uSunDirection: { value: THREE.Vector3 }
}

function createRidgeGeometry(
  seed: number,
  height: number,
): THREE.BufferGeometry {
  const segments = 46
  const width = 960
  const positions = new Float32Array(segments * 2 * 3)
  let state = seed >>> 0
  const random = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
  let previous = 0.55
  for (let i = 0; i < segments; i++) {
    const x = (i / (segments - 1) - 0.5) * width
    const broad = Math.sin(i * 0.39 + seed) * 0.2
    const target = 0.34 + broad + random() * 0.48
    previous += (target - previous) * 0.55
    positions[i * 6] = x
    positions[i * 6 + 1] = previous * height
    positions[i * 6 + 2] = 0
    positions[i * 6 + 3] = x
    positions[i * 6 + 4] = -110
    positions[i * 6 + 5] = 0
  }
  const indices: number[] = []
  for (let i = 0; i < segments - 1; i++) {
    const top = i * 2
    indices.push(top, top + 1, top + 2, top + 2, top + 1, top + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function opaqueColor(value: string): string {
  const rgba = /^rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)$/.exec(value)
  return rgba ? `rgb(${rgba[1]},${rgba[2]},${rgba[3]})` : value
}

/** Sky, distant depth layers, and the single shadow-casting sun. */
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
  private readonly ridges: Array<
    THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  >
  private readonly lightTarget = new THREE.Object3D()

  constructor(quality: RenderQuality) {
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

    this.ridges = [
      new THREE.Mesh(
        createRidgeGeometry(17, 115),
        new THREE.MeshBasicMaterial({ color: '#617fa7', fog: false }),
      ),
      new THREE.Mesh(
        createRidgeGeometry(73, 90),
        new THREE.MeshBasicMaterial({ color: '#466587', fog: false }),
      ),
    ]
    this.ridges[0].position.z = -510
    this.ridges[0].position.y = -16
    this.ridges[0].renderOrder = -20
    this.ridges[1].position.z = -400
    this.ridges[1].position.y = -18
    this.ridges[1].renderOrder = -19
    for (const ridge of this.ridges) ridge.frustumCulled = false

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
      ...this.ridges,
      this.hemisphere,
      this.sunlight,
      this.lightTarget,
    )
  }

  configure(level: LevelDef): void {
    this.skyUniforms.uSkyTop.value.set(level.palette.skyTop)
    this.skyUniforms.uSkyBottom.value.set(level.palette.skyBottom)
    this.skyUniforms.uSunColor.value.set(level.palette.sun)
    this.skyUniforms.uSunGlow.value.set(opaqueColor(level.palette.sunGlow))
    this.ridges[0].material.color.set(level.palette.ridgeFar)
    this.ridges[1].material.color.set(level.palette.ridgeNear)
    this.hemisphere.color.set(
      level.id === 'snowboard' ? '#e9f4ff' : level.palette.skyBottom,
    )
    this.hemisphere.groundColor.set(
      level.water ? '#255469' : level.palette.ridgeNear,
    )
    this.sunlight.color.set(level.palette.sun)
    this.sunlight.intensity = level.id === 'skateboard' ? 2.65 : 3.2
  }

  update(camera: THREE.Camera, focusX: number): void {
    this.sky.position.copy(camera.position)
    this.ridges[0].position.x = -focusX * 0.08
    this.ridges[1].position.x = -focusX * 0.18
    this.sunlight.position.set(focusX - 48, 88, 34)
    this.lightTarget.position.set(focusX, 0, -48)
    this.lightTarget.updateMatrixWorld()
  }

  dispose(): void {
    this.sky.geometry.dispose()
    this.sky.material.dispose()
    for (const ridge of this.ridges) {
      ridge.geometry.dispose()
      ridge.material.dispose()
    }
    this.sunlight.dispose()
  }
}
