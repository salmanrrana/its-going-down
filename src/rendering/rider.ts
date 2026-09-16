import * as THREE from 'three'
import { clamp } from '../core/math'
import type { RenderState } from '../game/render-state'
import type { LevelId } from '../game/types'
import { createRider } from './models'

export interface RiderVisual {
  readonly root: THREE.Group
  /** Pose local joints. The renderer owns root position, heading, lean and visibility. */
  update(state: RenderState): void
  dispose(): void
}

type Point = readonly [number, number, number]
type Surface =
  'shell' | 'pants' | 'dark' | 'skin' | 'snow' | 'accent' | 'lens' | 'metal'

/** Small reusable geometry/material palette keeps an articulated athlete inexpensive. */
class Rig {
  readonly root = new THREE.Group()
  readonly materials: Record<Surface, THREE.MeshStandardMaterial>
  private readonly geometries = new Set<THREE.BufferGeometry>()
  private readonly sphere = this.own(new THREE.SphereGeometry(1, 12, 8))
  private readonly box = this.own(new THREE.BoxGeometry())
  private readonly cylinder = this.own(new THREE.CylinderGeometry(1, 1, 1, 10))
  private readonly up = new THREE.Vector3(0, 1, 0)
  private readonly direction = new THREE.Vector3()
  private readonly start = new THREE.Vector3()
  private readonly end = new THREE.Vector3()

  constructor(id: LevelId) {
    this.root.name = `${id}-rider`
    const palette: Record<Surface, string> = {
      shell: id === 'surf' ? '#1e7c87' : '#ee572e',
      pants: '#23384c',
      dark: '#142330',
      skin: '#d79c76',
      snow: '#e8f2ef',
      accent: '#daff74',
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
  connect(mesh: THREE.Mesh, from: Point, to: Point, radius: number): void {
    this.start.set(...from)
    this.end.set(...to)
    this.direction.subVectors(this.end, this.start)
    const length = this.direction.length()
    mesh.position.copy(this.start).addScaledVector(this.direction, 0.5)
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

function createAthlete(id: LevelId): RiderVisual {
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
  const yaw = sideways ? Math.PI / 2 - 0.18 : 0
  torso.rotation.y = yaw
  // Bind boots perpendicular to the deck, with a small outward duck angle.
  for (const leg of legs)
    leg.boot.rotation.y = sideways ? Math.PI / 2 + leg.side * 0.16 : 0

  const update = (s: RenderState): void => {
    const landing = clamp(s.landingImpact, 0, 1)
    const carve = clamp(s.carve, -1, 1)
    const tuck = s.airborne ? 0.26 : 0
    const crouch = landing * 0.5 + tuck + Math.abs(carve) * 0.11
    const pelvisY = (surf ? 1.75 : 1.95) - crouch
    const chestY = pelvisY + 0.57
    const leanX = carve * 0.14
    torso.position.set(leanX, chestY, -0.08)
    torso.rotation.z = -carve * 0.09
    torso.rotation.x = -0.12 - landing * 0.12
    head.position.set(leanX - 0.04, chestY + 1.04, -0.15)
    // Head has its own heading: the athlete looks over the leading shoulder downhill.
    head.rotation.set(-landing * 0.06, -s.steer * 0.16, -carve * 0.08)
    for (const leg of legs) {
      const side = leg.side
      const stride =
        blades && !s.airborne
          ? Math.max(
              0,
              Math.sin(s.time * (3 + s.speed01 * 5) + (side > 0 ? Math.PI : 0)),
            ) * s.speed01
          : 0
      const foot: Point = sideways
        ? [0, surf ? 0.19 : 0.24, side * (surf ? 0.9 : 0.72)]
        : [
            side * (0.38 + stride * 0.38),
            0.36 + stride * 0.11,
            side * 0.3 + stride * 0.35,
          ]
      leg.boot.position.set(...foot)
      const ankle: Point = [foot[0], foot[1] + (surf ? 0.11 : 0.36), foot[2]]
      const hip: Point = sideways
        ? [leanX, pelvisY, side * 0.35]
        : [side * 0.32 + leanX, pelvisY, 0.08]
      const knee: Point = sideways
        ? [-0.45 - crouch * 0.5 + leanX * 0.4, pelvisY * 0.56, side * 0.63]
        : [side * (0.4 + stride * 0.14), pelvisY * 0.58, -0.42 - crouch * 0.3]
      rig.connect(leg.thigh, hip, knee, 0.26)
      rig.connect(leg.shin, knee, ankle, 0.225)
      leg.knee.position.set(...knee)
      const shoulder: Point = [
        leanX + Math.cos(yaw) * side * 0.57,
        chestY + 0.35,
        -0.08 - Math.sin(yaw) * side * 0.57,
      ]
      const elbow: Point = sideways
        ? [
            leanX - 0.2 - carve * side * 0.08,
            chestY - 0.05 + tuck,
            -side * 1.03,
          ]
        : [side * 0.88, chestY - 0.15, 0.12 + stride * side * 0.35]
      const hand: Point = sideways
        ? [-0.52 - carve * 0.15, chestY - 0.38 + tuck, -side * (1.28 + tuck)]
        : [side * 0.85, chestY - 0.42, -0.38 + stride * side * 0.3]
      rig.connect(leg.upperArm, shoulder, elbow, 0.215)
      rig.connect(leg.forearm, elbow, hand, 0.18)
      leg.glove.position.set(...hand)
    }
  }
  const root = new THREE.Group()
  root.name = `${id}-rider-visual`
  // Keep the complete pose above the wheel contact plane; the renderer positions this outer root.
  rig.root.position.y = id === 'skateboard' ? 0.4 : 0
  root.add(rig.root)
  return { root, update, dispose: () => rig.dispose() }
}

function createVehicle(id: LevelId): RiderVisual {
  const rig = new Rig(id)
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
  wheel.position.set(0, id === 'car' ? 1.8 : 1.85, id === 'boat' ? -0.35 : -0.6)
  wheel.rotation.x = -0.45
  wheel.castShadow = true
  rig.root.add(wheel)
  return {
    root: rig.root,
    update: (state) => {
      wheel.rotation.z = -state.steer * 0.5
    },
    dispose: () => {
      rig.dispose()
      material.dispose()
    },
  }
}

export function createRiderVisual(id: LevelId): RiderVisual {
  return id === 'car' || id === 'gokart' || id === 'boat'
    ? createVehicle(id)
    : createAthlete(id)
}
