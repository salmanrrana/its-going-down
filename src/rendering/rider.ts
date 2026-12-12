import * as THREE from 'three'
import { clamp, damp, lerp } from '../core/math'
import type { RenderState } from '../game/render-state'
import type { LevelId } from '../game/types'
import { travelHeading } from './course'
import { createRider, vehicleColorSetter } from './models'

interface RiderRig {
  readonly root: THREE.Group
  pose(state: RenderState, motion: RiderMotion): void
  /** Recolour clothing or the body panels when a pooled rig gets a new rider. */
  setColor(color: number): void
  dispose(): void
}

export interface RiderVisual extends Pick<
  RiderRig,
  'root' | 'dispose' | 'setColor'
> {
  /** Pose the local joints and return the motion used to place the root. */
  update(state: RenderState, delta?: number, slope?: number): RiderMotion
  reset(): void
}

/** Smooth the rendered rig between fixed ticks without feeding back into gameplay. */
export class RiderMotion {
  heading = 0
  pitch = 0
  roll = 0
  air = 0
  compression = 0
  stride = 0
  slopeLoad = 0
  lift = 0
  private spin = 0
  private speed = 0
  private lateral = 0
  private grade = 0
  private compressionSpeed = 0
  private ready = false

  constructor(
    private readonly id: LevelId,
    private readonly bob = 0,
  ) {}

  reset(): void {
    this.ready = false
  }

  /** Apply a stable, slightly underdamped spring to the interpolated landing load. */
  private absorbLanding(impact: number, delta: number): void {
    const damping = 17
    const frequency = 25
    const decay = Math.exp(-damping * delta)
    const cosine = Math.cos(frequency * delta)
    const sine = Math.sin(frequency * delta)
    const offset = this.compression - impact
    const wave = (this.compressionSpeed + damping * offset) / frequency
    const next = (offset * cosine + wave * sine) * decay
    this.compressionSpeed =
      (-offset * sine + wave * cosine) * frequency * decay - damping * next
    this.compression = impact + next
  }

  update(s: RenderState, delta: number, slope: number): void {
    const groundPitch = clamp(slope, -0.65, 0.65)
    const heading = travelHeading(s.speed, s.lateralVelocity, s.steer)
    const strideRate = 3 + clamp(s.speed01, 0, 1.1) * 5
    if (!this.ready) {
      this.ready = true
      this.speed = s.speed
      this.lateral = s.lateralVelocity
      this.grade = groundPitch
      this.heading = heading
      this.pitch = groundPitch
      this.roll = 0
      this.air = Number(s.airborne)
      this.spin = s.spin
      this.compression = 0
      this.compressionSpeed = 0
      this.stride = (s.time * strideRate) % (2 * Math.PI)
    }

    this.air = damp(this.air, Number(s.airborne), 15, delta)
    this.spin = damp(this.spin, s.spin, s.airborne ? 26 : 10, delta)
    this.speed = damp(this.speed, s.speed, 10, delta)
    this.lateral = damp(this.lateral, s.lateralVelocity, 9, delta)
    this.grade = damp(this.grade, groundPitch, 12, delta)
    this.slopeLoad = clamp((groundPitch - this.grade) * 1.3, -0.09, 0.15)
    this.absorbLanding(clamp(s.landingImpact, 0, 1), delta)
    this.stride = (this.stride + strideRate * delta) % (2 * Math.PI)

    const wheeled = this.id === 'car' || this.id === 'gokart'
    const boat = this.id === 'boat'
    const surf = this.id === 'surf'
    const water = boat || surf
    const contact = 1 - this.air
    const swell = s.time * (boat ? 4.2 : 3.9)
    const planing = boat ? 0.105 * clamp(s.speed01, 0, 1.08) : 0
    const waterPitch = water ? planing + Math.sin(swell) * this.bob * 0.13 : 0
    const weightShift = wheeled
      ? clamp((s.speed - this.speed) * 0.000055, -0.1, 0.07)
      : 0
    const dive = (boat ? 0.22 : wheeled ? 0.12 : 0.045) * this.compression
    const airPitch = clamp(s.verticalVelocity * 0.000087, -0.29, 0.29)
    this.pitch = damp(
      this.pitch,
      lerp(groundPitch + waterPitch + weightShift - dive, airPitch, this.air),
      19,
      delta,
    )
    this.heading = damp(this.heading, heading + this.spin, 16, delta)
    const sideLoad = clamp(
      (s.lateralVelocity - this.lateral) * 0.00006,
      -0.07,
      0.07,
    )
    const lean = wheeled
      ? s.lean * 0.2 + sideLoad
      : -s.lean * (boat ? 0.43 : 0.52) - sideLoad * 0.35
    this.roll = damp(
      this.roll,
      lean * (1 - this.air * 0.45) +
        (water ? Math.sin(swell + 1) * 0.045 * contact : 0),
      13,
      delta,
    )

    // Bias the leaned rig away from the contact plane and keep the body response small.
    const edge = Math.abs(Math.sin(this.roll)) * (wheeled ? 1.32 : 0.48)
    const bob = water
      ? Math.sin(swell - 0.65) * this.bob * (boat ? 0.28 : 0.16)
      : 0
    const suspension = (boat ? 0.19 : wheeled ? 0.13 : 0) * this.compression
    this.lift = (edge + bob + planing - suspension) * contact
  }
}

type Point = readonly [number, number, number]
type Surface =
  'shell' | 'pants' | 'dark' | 'skin' | 'snow' | 'accent' | 'lens' | 'metal'

/** Small reusable geometry/material palette keeps an articulated athlete inexpensive. */
class Rig {
  readonly root = new THREE.Group()
  readonly materials: Record<Surface, THREE.MeshStandardMaterial>
  private readonly geometries = new Set<THREE.BufferGeometry>()
  private readonly sphere = this.own(new THREE.SphereGeometry(1, 16, 10))
  private readonly box = this.own(new THREE.BoxGeometry())
  private readonly cylinder = this.own(
    new THREE.CylinderGeometry(0.87, 1.08, 1, 12),
  )
  private readonly up = new THREE.Vector3(0, 1, 0)
  private readonly direction = new THREE.Vector3()

  constructor(id: LevelId) {
    this.root.name = `${id}-rider`
    const palette: Record<Surface, string> = {
      shell:
        id === 'surf'
          ? '#18b6c1'
          : id === 'rollerblade'
            ? '#ec4266'
            : '#ff6128',
      pants: '#334765',
      dark: '#142330',
      skin: '#d79c76',
      snow: '#e8f2ef',
      accent: id === 'skateboard' ? '#60deff' : '#e0ff59',
      lens: '#7dc8dc',
      metal: '#91a7b6',
    }
    this.materials = Object.fromEntries(
      Object.entries(palette).map(([key, color]) => [
        key,
        new THREE.MeshStandardMaterial({
          color,
          roughness: key === 'lens' ? 0.16 : key === 'metal' ? 0.35 : 0.76,
          metalness: key === 'lens' ? 0.45 : key === 'metal' ? 0.6 : 0.02,
        }),
      ]),
    ) as Record<Surface, THREE.MeshStandardMaterial>
  }

  own(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    this.geometries.add(geometry)
    return geometry
  }

  part(
    parent: THREE.Object3D,
    name: string,
    surface: Surface,
    position: Point,
    scale: Point,
    rounded = false,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      rounded ? this.sphere : this.box,
      this.materials[surface],
    )
    mesh.name = name
    mesh.position.set(...position)
    mesh.scale.set(...scale)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  joint(name: string, parent: THREE.Object3D = this.root): THREE.Group {
    const joint = new THREE.Group()
    joint.name = name
    parent.add(joint)
    return joint
  }

  segment(name: string, surface: Surface): THREE.Mesh {
    const mesh = new THREE.Mesh(this.cylinder, this.materials[surface])
    mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.root.add(mesh)
    return mesh
  }

  /** Link endpoints directly, keeping bindings planted as knees and hips compress. */
  connect(
    mesh: THREE.Mesh,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
  ): void {
    this.direction.subVectors(to, from)
    const length = this.direction.length()
    mesh.position.copy(from).addScaledVector(this.direction, 0.5)
    mesh.scale.set(radius, Math.max(length, 0.001), radius)
    mesh.quaternion.setFromUnitVectors(this.up, this.direction.normalize())
  }

  dispose(): void {
    this.geometries.forEach((geometry) => geometry.dispose())
    Object.values(this.materials).forEach((material) => material.dispose())
  }
}

/** Rounded, thin board with lifted tips; long axis always follows downhill −Z. */
function boardGeometry(width: number, length: number): THREE.BufferGeometry {
  const outline = new THREE.Shape()
  outline.absellipse(0, 0, width / 2, length / 2, 0, Math.PI * 2, false, 0)
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: 0.12,
    bevelEnabled: true,
    bevelSize: 0.035,
    bevelThickness: 0.025,
    bevelSegments: 2,
    steps: 1,
    curveSegments: 16,
  })
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position')
  for (let i = 0; i < positions.count; i++) {
    const nose = Math.max(0, Math.abs(positions.getZ(i)) / (length / 2) - 0.7)
    positions.setY(i, positions.getY(i) + nose * nose * 3.5)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** Build an articulated athlete whose feet stay bound to its equipment. */
function createAthlete(id: LevelId): RiderRig {
  const rig = new Rig(id)
  const snowboard = id === 'snowboard'
  const surf = id === 'surf'
  const blades = id === 'rollerblade'
  const sideways = !blades
  const equipment = rig.joint('equipment')
  if (!blades) {
    const deck = new THREE.Mesh(
      rig.own(
        boardGeometry(surf ? 1.32 : 1.08, surf ? 5.3 : snowboard ? 4.55 : 3.3),
      ),
      rig.materials.accent,
    )
    deck.name = 'board'
    deck.castShadow = true
    deck.receiveShadow = true
    equipment.add(deck)
    rig.part(
      equipment,
      'deck-inlay',
      'dark',
      [0, 0.155, 0],
      [0.34, 0.025, surf ? 3.8 : 2.7],
    )
    rig.part(
      equipment,
      'nose-mark',
      'snow',
      [0, 0.24, surf ? -2.1 : -1.5],
      [0.72, 0.045, 0.18],
    )
  }

  const body = rig.joint('body')
  const torso = rig.joint('torso', body)
  const chest = rig.part(
    torso,
    'jacket',
    'shell',
    [0, 0.1, 0],
    [0.7, 0.83, 0.43],
    true,
  )
  chest.rotation.x = -0.08
  rig.part(torso, 'jacket-hem', 'pants', [0, -0.55, 0], [1.1, 0.17, 0.67])
  rig.part(torso, 'zipper', 'dark', [0, 0.16, -0.424], [0.035, 1.05, 0.035])
  rig.part(
    torso,
    'chest-panel',
    'snow',
    [0.28, 0.37, -0.39],
    [0.37, 0.12, 0.08],
  )
  if (snowboard) {
    rig.part(
      torso,
      'backpack',
      'dark',
      [0, 0.04, 0.46],
      [0.46, 0.58, 0.22],
      true,
    )
    rig.part(
      torso,
      'backpack-panel',
      'shell',
      [0, 0.05, 0.64],
      [0.55, 0.58, 0.08],
    )
    for (const side of [-1, 1])
      rig.part(
        torso,
        'pack-strap',
        'dark',
        [side * 0.42, 0.2, -0.37],
        [0.1, 1.06, 0.12],
      )
  }
  const head = rig.joint('head', body)
  rig.part(head, 'neck', 'skin', [0, -0.48, 0], [0.23, 0.3, 0.23], true)
  rig.part(head, 'face', 'skin', [0, 0, -0.03], [0.47, 0.57, 0.45], true)
  rig.part(
    head,
    surf ? 'hair' : 'helmet',
    surf ? 'dark' : 'accent',
    [0, 0.18, 0.035],
    [0.55, 0.48, 0.52],
    true,
  )
  rig.part(head, 'nose', 'skin', [0, -0.12, -0.465], [0.12, 0.15, 0.15], true)
  rig.part(head, 'goggle-frame', 'dark', [0, 0.015, -0.422], [0.85, 0.25, 0.14])
  rig.part(head, 'goggle-lens', 'lens', [0, 0.03, -0.501], [0.7, 0.15, 0.035])
  if (!surf) {
    rig.part(
      head,
      'helmet-strap',
      'dark',
      [0, -0.05, 0.465],
      [0.78, 0.14, 0.08],
    )
    rig.part(
      head,
      'helmet-band',
      'dark',
      [0, 0.08, 0.03],
      [0.56, 0.082, 0.53],
      true,
    )
    rig.part(
      head,
      'helmet-stripe',
      'snow',
      [0, 0.2, 0.055],
      [0.09, 0.47, 0.52],
      true,
    )
    for (const side of [-1, 1])
      rig.part(
        head,
        'helmet-vent',
        'dark',
        [side * 0.2, 0.62, -0.05],
        [0.1, 0.02, 0.28],
      )
  }
  const legs = [-1, 1].map((side) => {
    const boot = rig.joint(side === -1 ? 'front-boot' : 'back-boot', equipment)
    rig.part(
      boot,
      'boot',
      surf ? 'skin' : 'dark',
      [0, 0.18, -0.12],
      surf ? [0.18, 0.11, 0.4] : [0.24, 0.3, 0.4],
      true,
    )
    if (snowboard) {
      rig.part(boot, 'binding', 'snow', [0, 0.26, -0.1], [0.52, 0.15, 0.25])
      rig.part(
        boot,
        'binding-highback',
        'dark',
        [0, 0.29, 0.21],
        [0.48, 0.58, 0.1],
      )
    }
    if (blades) {
      rig.part(
        boot,
        'skate-frame',
        'metal',
        [0, -0.07, -0.04],
        [0.15, 0.14, 0.82],
      )
      for (const z of [-0.34, -0.1, 0.14, 0.38])
        rig.part(
          boot,
          'skate-wheel',
          'accent',
          [0, -0.19, z],
          [0.11, 0.15, 0.15],
          true,
        )
    }
    if (id === 'skateboard') {
      rig.part(
        equipment,
        'truck',
        'metal',
        [0, -0.13, side * 0.99],
        [0.94, 0.12, 0.14],
      )
      for (const x of [-0.47, 0.47])
        rig.part(
          equipment,
          'wheel',
          'snow',
          [x, -0.2, side * 0.99],
          [0.13, 0.2, 0.2],
          true,
        )
    }
    return {
      side,
      boot,
      thigh: rig.segment(`${side}-thigh`, 'pants'),
      shin: rig.segment(`${side}-shin`, 'pants'),
      knee: rig.part(
        rig.root,
        `${side}-knee`,
        'pants',
        [0, 0, 0],
        [0.26, 0.28, 0.25],
        true,
      ),
      upperArm: rig.segment(`${side}-upper-arm`, surf ? 'skin' : 'shell'),
      forearm: rig.segment(`${side}-forearm`, surf ? 'skin' : 'shell'),
      elbow: rig.part(
        rig.root,
        'elbow',
        surf ? 'skin' : 'shell',
        [0, 0, 0],
        [0.2, 0.2, 0.2],
        true,
      ),
      glove: rig.part(
        rig.root,
        `${side}-hand`,
        surf ? 'skin' : 'dark',
        [0, 0, 0],
        [0.2, 0.25, 0.2],
        true,
      ),
    }
  })
  const yaw = sideways ? 1.08 : 0
  torso.rotation.y = yaw
  torso.rotation.order = 'ZXY'
  // Bind boots perpendicular to the deck, with a small outward duck angle.
  for (const leg of legs)
    leg.boot.rotation.y = sideways ? Math.PI / 2 + leg.side * 0.16 : 0

  const foot = new THREE.Vector3()
  const ankle = new THREE.Vector3()
  const hip = new THREE.Vector3()
  const knee = new THREE.Vector3()
  const shoulder = new THREE.Vector3()
  const elbow = new THREE.Vector3()
  const hand = new THREE.Vector3()

  const pose = (s: RenderState, motion: RiderMotion): void => {
    const landing = motion.compression
    const carve = clamp(s.carve, -1, 1)
    const tuck = motion.air * 0.26
    const crouch =
      landing * 0.55 + tuck + Math.abs(carve) * 0.11 + motion.slopeLoad
    const pelvisY = (surf ? 1.75 : 1.95) - crouch - s.speed01 * 0.18
    const chestY = pelvisY + 0.57
    const leanX = carve * 0.21
    torso.position.set(leanX, chestY, -0.08)
    torso.rotation.z = -carve * 0.16
    torso.rotation.x = -0.15 - s.speed01 * 0.18 - landing * 0.12
    head.position.set(leanX - 0.04, chestY + 1.01, -0.23 - s.speed01 * 0.21)
    // Head has its own heading: the athlete looks over the leading shoulder downhill.
    head.rotation.set(-landing * 0.06, -s.steer * 0.16, -carve * 0.08)
    for (const leg of legs) {
      const side = leg.side
      const stride = blades
        ? Math.max(0, Math.sin(motion.stride + (side > 0 ? Math.PI : 0))) *
          s.speed01 *
          (1 - motion.air)
        : 0
      if (sideways) {
        foot.set(0, surf ? 0.19 : 0.24, side * (surf ? 0.9 : 0.72))
        hip.set(leanX, pelvisY, side * 0.35)
        knee.set(
          -0.45 - crouch * 0.5 + leanX * 0.4,
          pelvisY * 0.56,
          side * 0.63,
        )
        elbow.set(
          leanX + side * (surf ? 0.83 : 0.64) - 0.14 - carve * side * 0.08,
          chestY - 0.05 + tuck - carve * side * 0.13,
          -side * 1.03,
        )
        hand.set(
          leanX + side * (surf ? 1.13 : 0.86) - 0.28 - carve * 0.18,
          chestY - 0.38 + tuck - carve * side * 0.22,
          -side * (1.28 + tuck),
        )
      } else {
        foot.set(
          side * (0.38 + stride * 0.38),
          0.36 + stride * 0.11,
          side * 0.3 + stride * 0.35,
        )
        hip.set(side * 0.32 + leanX, pelvisY, 0.08)
        knee.set(
          side * (0.4 + stride * 0.14),
          pelvisY * 0.58,
          -0.42 - crouch * 0.3,
        )
        elbow.set(side * 0.88, chestY - 0.15, 0.12 + stride * side * 0.35)
        hand.set(side * 0.85, chestY - 0.42, -0.38 + stride * side * 0.3)
      }
      leg.boot.position.copy(foot)
      ankle.set(foot.x, foot.y + (surf ? 0.11 : 0.36), foot.z)
      rig.connect(leg.thigh, hip, knee, 0.26)
      rig.connect(leg.shin, knee, ankle, 0.225)
      leg.knee.position.copy(knee)
      shoulder.set(
        leanX + Math.cos(yaw) * side * 0.57,
        chestY + 0.35,
        -0.08 - Math.sin(yaw) * side * 0.57,
      )
      rig.connect(leg.upperArm, shoulder, elbow, 0.215)
      rig.connect(leg.forearm, elbow, hand, 0.18)
      leg.elbow.position.copy(elbow)
      leg.glove.position.copy(hand)
    }
  }
  const root = new THREE.Group()
  root.name = `${id}-rider-visual`
  // Keep the complete pose above the wheel contact plane; the renderer positions this outer root.
  rig.root.position.y = id === 'skateboard' ? 0.4 : 0
  root.add(rig.root)
  return {
    root,
    pose,
    setColor: (color) => {
      rig.materials.shell.color.setHex(color)
      rig.materials.accent.color.setHex(color)
    },
    dispose: () => rig.dispose(),
  }
}

/** Build a vehicle with an independent steering wheel on the sprung chassis. */
function createVehicle(id: LevelId): RiderRig {
  const rig = new Rig(id)
  // Leave room for the outside wheels and bumpers to swing out during a hard carve.
  rig.root.scale.setScalar(id === 'car' ? 0.88 : id === 'gokart' ? 0.92 : 1)
  const geometry = rig.own(createRider(id))
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.12,
  })
  const vehicle = new THREE.Mesh(geometry, material)
  vehicle.name = 'vehicle'
  vehicle.castShadow = true
  vehicle.receiveShadow = true
  rig.root.add(vehicle)
  const wheel = new THREE.Mesh(
    rig.own(new THREE.TorusGeometry(0.34, 0.045, 6, 16)),
    rig.materials.dark,
  )
  wheel.name = 'steering-wheel'
  wheel.position.set(
    0,
    id === 'boat' ? 1.34 : id === 'car' ? 1.8 : 1.85,
    id === 'boat' ? -0.35 : -0.6,
  )
  wheel.rotation.x = -0.45
  wheel.castShadow = true
  rig.root.add(wheel)
  return {
    root: rig.root,
    setColor: vehicleColorSetter(geometry),
    pose: (state) => {
      wheel.rotation.z = -state.steer * 0.5
    },
    dispose: () => {
      rig.dispose()
      material.dispose()
    },
  }
}

/** Keep movement state local to the rider so it can be reset with the course. */
export function createRiderVisual(id: LevelId, bob?: number): RiderVisual {
  const rig =
    id === 'car' || id === 'gokart' || id === 'boat'
      ? createVehicle(id)
      : createAthlete(id)
  const motion = new RiderMotion(id, bob)
  return {
    root: rig.root,
    setColor: rig.setColor,
    dispose: rig.dispose,
    update: (state, delta = 1 / 60, slope = 0) => {
      motion.update(state, delta, slope)
      rig.pose(state, motion)
      return motion
    },
    reset: () => motion.reset(),
  }
}
