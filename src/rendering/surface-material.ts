import * as THREE from 'three'
import type { LevelDef } from '../game/types'
import { WORLD_SCALE } from './course'

const surfaceFunctions = `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uWidth;
  uniform vec3 uRider;
  uniform vec3 uLaneA, uLaneB, uGroundA, uGroundB, uEdgeA, uEdgeB, uLine, uSky;
  varying vec2 vCourse;

  vec2 noisePair(vec2 p) {
    return texture2D(uNoise, p / 256.0).rg;
  }

  // Antialias painted lines and narrow tracks where they converge in the distance.
  float stripe(float offset, float halfWidth) {
    float aa = max(0.005, fwidth(offset) * 0.55);
    return 1.0 - smoothstep(halfWidth - aa, halfWidth + aa, abs(offset));
  }
`

const paintSurface = `
  vec2 p = vCourse;
  float edge = abs(p.x) - uWidth;
  float broad = noisePair(p * 0.105).r;
  float detail = noisePair(p * 1.45).g;
  float grain = noisePair(p * 9.0).r - 0.5;
  vec3 lane = mix(uLaneA, uLaneB, broad);
  vec3 ground = mix(uGroundA, uGroundB, broad) * (0.79 + 0.32 * detail + 0.25 * grain);
  vec3 paint = mix(uEdgeA, uEdgeB, step(0.5, fract(p.y / 8.0)));
  vec3 surface = lane;
  vec2 slope = vec2(0.);
  bool wet = false;

  #if defined(RIDE_BOAT) || defined(RIDE_SURF) || defined(RIDE_ROLLERBLADE)
    #ifdef RIDE_BOAT
      wet = edge < (broad - 0.5) * 1.7;
    #elif defined(RIDE_ROLLERBLADE)
      wet = p.x > uWidth + 9.0;
    #else
      wet = true;
    #endif
    vec2 drift = vec2(uTime * 0.58, -uTime * 0.74);
    vec2 swell = noisePair(p * vec2(0.14, 0.5) + drift * 0.38) - 0.5;
    vec2 ripple = noisePair(p * vec2(0.53, 1.8) + swell + drift) - 0.5;
    vec2 chop = noisePair(p * vec2(1.3, 4.6) - drift * 1.4) - 0.5;
    if (wet) {
      slope = swell * 0.24 + ripple * 0.19 + chop * 0.12;
      float foam = 0.;
      #ifdef RIDE_SURF
        float crest = -p.x - uWidth;
        surface = mix(lane, ground, smoothstep(0., 16., edge));
        surface = mix(surface, vec3(0.02, 0.53, 0.52), smoothstep(-10., 17., crest));
        foam = smoothstep(0.54, 0.78, detail * 0.43 + broad * 0.38 + ripple.y * 0.36
          + smoothstep(6., 28., crest) * 0.37);
        foam += (1.0 - smoothstep(0.0, 3.6, abs(edge + 2.8 * swell.x))) * max(0., ripple.x + chop.y);
      #elif defined(RIDE_BOAT)
        surface *= 1.0 - 0.55 * smoothstep(-16., 0., edge + swell.x * 5.);
        foam = smoothstep(-2.2, 0.8, edge + ripple.x + swell.y) * 0.45;
      #else
        surface = vec3(0.016, 0.29, 0.42);
        foam = smoothstep(-12., -8., -edge + ripple.x);
      #endif
      surface *= 0.94 + 0.32 * swell.x + 0.28 * ripple.y;
      surface = mix(surface, vec3(0.68, 0.94, 0.96), clamp(foam, 0., 1.));
    } else {
      surface = ground;
    }
  #endif

  #ifdef RIDE_SNOWBOARD
    // Groomed ridges, then two older, curving carve lines across the piste.
    float grooves = sin(p.x * 19.0 + broad * 0.45) * (1.0 - smoothstep(0.09, 0.32, fwidth(p.x)));
    float arc = p.x - 7.5 * sin(p.y * 0.048 + 0.6);
    float trace = stripe(arc, 0.17) + stripe(p.x + 6.0 + 5.8 * sin(p.y * 0.073), 0.12);
    float bank = smoothstep(-3.5, 2.0, edge + 3.0 * (broad - 0.5) + detail);
    surface = mix(lane, ground, bank);
    surface *= 0.86 + broad * 0.13 + detail * 0.075 + grain * 0.1;
    surface *= 1.0 + (grooves * 0.054 - trace * (0.22 + 0.13 * detail)) * (1.0 - bank);
    surface += smoothstep(0.31, 0.48, grain) * 0.35;
    slope = vec2(grooves * 0.04, (detail - 0.5) * 0.08);
  #elif defined(RIDE_CAR)
    float verge = smoothstep(-2.0, 1.7, edge + (broad - 0.5) * 3.0 + detail);
    float bend = p.x - 2.7 * sin(p.y * 0.036);
    float ruts = stripe(abs(bend) - 1.45, 0.56) + stripe(abs(bend + 7.3) - 1.45, 0.41);
    float dust = noisePair(vec2(bend * 3.5, p.y * 0.34)).r;
    surface = mix(lane, ground, verge);
    surface *= 0.66 + broad * 0.38 + detail * 0.24 + grain * 0.4;
    surface *= 1.0 + (dust - 0.5) * 0.32 - ruts * (0.12 + dust * 0.28);
    surface += smoothstep(0.63, 0.86, detail + grain * 0.35) * vec3(0.11, 0.051, 0.026);
  #elif defined(RIDE_ROLLERBLADE)
    vec2 tile = p / vec2(3.6, 2.2);
    tile.x += 0.5 * mod(floor(tile.y), 2.);
    vec2 joint = fract(tile + 0.5) - 0.5;
    float seams = max(stripe(joint.x, 0.008), stripe(joint.y, 0.012));
    if (!wet) {
      surface = edge < 0. ? lane : ground;
      surface *= 0.86 + detail * 0.12 + grain * 0.15 + noisePair(floor(tile)).r * 0.15 - seams * 0.3;
      if (edge > -0.64 && edge < 0.0) surface = paint;
    }
  #elif defined(RIDE_SKATEBOARD) || defined(RIDE_GOKART)
    float wear = noisePair(p * vec2(1.8, 0.13)).r;
    float tyre = stripe(abs(p.x + 4.5 * sin(p.y * 0.042)) - 1.4, 0.41);
    surface *= 0.77 + 0.2 * wear + 0.2 * detail + 0.48 * grain - tyre * (0.22 + 0.15 * wear);
    #ifdef RIDE_SKATEBOARD
      // Twin recessed cable-car rails and a worn yellow centre stripe.
      float rail = abs(abs(p.x) - 6.6) - 1.52;
      surface *= 1.0 - 0.65 * stripe(rail, 0.23);
      surface += vec3(0.22, 0.22, 0.25) * stripe(rail, 0.084);
      surface = mix(surface, uLine, stripe(abs(p.x) - 0.28, 0.13) * (0.74 + grain * 0.45));
      if (edge > 0.) surface = ground * 1.65;
      if (edge > -0.35 && edge < 0.18) surface = uEdgeA;
    #else
      if (edge > 0.) surface = edge < 1.65 ? paint : ground;
      surface = mix(surface, uLine, stripe(edge + 0.32, 0.16));
    #endif
  #endif
  diffuseColor.rgb = surface;
`

/** One shared grid, with only the selected ride's surface code compiled into its shader. */
export class SurfaceMaterial {
  readonly material = new THREE.MeshStandardMaterial()
  private readonly uniforms = {
    uTime: { value: 0 },
    uWidth: { value: 0 },
    uRider: { value: new THREE.Vector3() },
    uLaneA: { value: new THREE.Color() },
    uLaneB: { value: new THREE.Color() },
    uGroundA: { value: new THREE.Color() },
    uGroundB: { value: new THREE.Color() },
    uEdgeA: { value: new THREE.Color() },
    uEdgeB: { value: new THREE.Color() },
    uSky: { value: new THREE.Color() },
    uLine: { value: new THREE.Color() },
  }

  constructor(noise: THREE.DataTexture) {
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, {
        uNoise: { value: noise },
      })
      shader.vertexShader =
        'varying vec2 vCourse;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vCourse = uv;',
        )
      shader.fragmentShader =
        surfaceFunctions +
        shader.fragmentShader
          .replace('#include <color_fragment>', paintSurface)
          .replace(
            '#include <roughnessmap_fragment>',
            `
          #include <roughnessmap_fragment>
          if (wet) roughnessFactor = 0.26;`,
          )
          .replace(
            '#include <normal_fragment_maps>',
            `
          #include <normal_fragment_maps>
          normal = normalize(normal + mat3(viewMatrix) * vec3(slope.x, 0.0, slope.y));`,
          )
          .replace(
            '#include <opaque_fragment>',
            `
          if (wet) {
            float grazing = 1.0 - max(0.0, dot(normal, normalize(vViewPosition)));
            outgoingLight = mix(outgoingLight, uSky, 0.035 + 0.42 * pow(grazing, 4.));
          }
          vec2 contact = (p - uRider.xy) * vec2(0.78, 0.45);
          outgoingLight *= 1. - 0.56 * exp(-dot(contact, contact) - uRider.z);
          #include <opaque_fragment>`,
          )
    }
  }

  configure(level: LevelDef): void {
    const { palette } = level
    const u = this.uniforms
    u.uWidth.value = level.roadWidth * WORLD_SCALE
    u.uLaneA.value.set(palette.laneA)
    u.uLaneB.value.set(palette.laneB)
    u.uGroundA.value.set(palette.groundA)
    u.uGroundB.value.set(palette.groundB)
    u.uEdgeA.value.set(palette.rumbleA)
    u.uEdgeB.value.set(palette.rumbleB)
    u.uLine.value.set(palette.centerLine ?? '#ffffff')
    u.uSky.value.set(palette.skyBottom)
    this.material.roughness = level.id === 'snowboard' ? 0.7 : 0.92
    this.material.defines = {
      STANDARD: '',
      [`RIDE_${level.id.toUpperCase()}`]: 1,
    }
    this.material.needsUpdate = true
  }

  update(time: number, travel: number, x: number, lift: number): void {
    this.uniforms.uTime.value = time
    this.uniforms.uRider.value.set(x, travel, lift)
  }

  dispose(): void {
    this.material.dispose()
  }
}
