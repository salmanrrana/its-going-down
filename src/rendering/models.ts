import * as THREE from 'three'
import { OBSTACLE_HALF_WIDTH } from '../game/constants'
import { WORLD_SCALE } from './course'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type {
  LevelDef,
  LevelId,
  ObstacleKind,
  SceneryKind,
} from '../game/types'

type Triple = [number, number, number]
export type ModelKind =
  | SceneryKind
  | ObstacleKind
  | 'distantPine'
  | 'distantBuilding'
  | 'coin'
  | 'ramp'
  | 'gate'
  | 'mountain'
  | 'cloud'
  | 'bridge'
  | 'wake'

/** Authored, vertex-painted meshes shared by instanced scenery and vehicles. */
class Model {
  private parts: THREE.BufferGeometry[] = []
  add(
    geometry: THREE.BufferGeometry,
    color: string,
    position: Triple,
    scale: Triple = [1, 1, 1],
    rotation: Triple = [0, 0, 0],
  ): void {
    const transform = new THREE.Object3D()
    transform.position.set(...position)
    transform.scale.set(...scale)
    transform.rotation.set(...rotation)
    transform.updateMatrix()
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone()
    geometry.dispose()
    g.deleteAttribute('uv')
    g.applyMatrix4(transform.matrix)
    const c = new THREE.Color(color)
    const colors = new Float32Array(g.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i)
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    this.parts.push(g)
  }
  box(color: string, p: Triple, s: Triple, r: Triple = [0, 0, 0]): void {
    this.add(new THREE.BoxGeometry(), color, p, s, r)
  }
  cone(color: string, p: Triple, s: Triple, sides = 9): void {
    this.add(new THREE.ConeGeometry(1, 1, sides), color, p, s)
  }
  rock(color: string, p: Triple, s: Triple): void {
    this.add(new THREE.IcosahedronGeometry(1, 1), color, p, s)
  }
  finish(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts)
    this.parts.forEach((part) => part.dispose())
    return merged
  }
}

const COLLIDABLE: ReadonlySet<ModelKind> = new Set([
  'rock',
  'tree',
  'cone',
  'barrel',
  'log',
  'car',
  'hydrant',
  'crate',
])

const INK = '#202540'
const WHITE = '#fff5de'
const RED = '#f54e36'
const GOLD = '#ffd75a'

/** Forked boughs alternate around the trunk. Snow rests on the upper faces. */
function pine(m: Model, snow: boolean, distant: boolean): void {
  m.add(new THREE.CylinderGeometry(0.12, 0.4, 9.5, 7), '#553d32', [0, 3.9, 0])
  for (let i = 0; i < 7; i++) {
    const radius = 2.85 - i * 0.36
    const y = 1.95 + i * 1.18
    m.cone('#18443e', [0, y + 0.55, 0], [radius * 0.8, 3.4, radius * 0.8], 7)
    if (distant) {
      m.cone(
        '#c5dcee',
        [0, y + 1.04, 0],
        [radius * 0.76, 2.48, radius * 0.76],
        7,
      )
      continue
    }
    for (let j = 0; j < 7; j++) {
      const a = i * 2.41 + (j * Math.PI * 2) / 7
      const span = radius * (0.94 + Math.sin(a * 9) * 0.12)
      const x = Math.sin(a) * span * 0.58
      const z = Math.cos(a) * span * 0.58
      const branch = (tint: string, rise: number, thickness: number) => {
        const bough = new THREE.ConeGeometry(1, 1, 5, 1, true)
        bough.scale(span * 0.41, span * 1.36, thickness)
        bough.rotateX(2.04).rotateY(a)
        m.add(bough, tint, [x, y + rise + Math.cos(a * 4) * 0.19, z])
      }
      branch(j % 2 ? '#236057' : '#17473f', 0, 0.53)
      if (snow) branch(j % 3 ? '#f3f8ff' : '#c8ddec', 0.32, 0.46)
    }
  }
  if (snow) m.cone('#eef8ff', [0, 9.95, 0], [0.61, 2.15, 0.61])
}

/** The folded centre ribs give each drooping frond a lit and shaded side. */
function palm(m: Model, compact: boolean): void {
  const segments = compact ? 4 : 6
  m.add(
    new THREE.CylinderGeometry(0.22, 0.48, 9.6, 8),
    '#94704b',
    [-0.35, 4.1, 0],
    [1, 1, 1],
    [0, 0, 0.085],
  )
  for (let i = 0; i < (compact ? 9 : 13); i++) {
    const a = i * 2.4
    const span = 4.7 - (i % 4) * 0.53
    const rise = 1.25 + (i % 4) * 0.47
    const vertices: number[] = []
    const point = (t: number, side: number): Triple => {
      const w = Math.sin(t * Math.PI) * 0.66 * side
      return [
        -0.74 + Math.sin(a) * t * span + Math.cos(a) * w,
        8.8 + t * (rise * 3.1 - 5.8 * t) - Math.abs(w) * 0.62,
        Math.cos(a) * t * span - Math.sin(a) * w,
      ]
    }
    for (let j = 0; j < segments; j++) {
      const t = j / segments
      for (const side of [-1, 1]) {
        const a = point(t, 0),
          b = point(t + 1 / segments, 0)
        const c = point(t + 0.06, side),
          d = point(Math.min(1, t + 1.02 / segments), side)
        // Both sides are visible when passing under the canopy.
        vertices.push(
          ...a,
          ...b,
          ...c,
          ...c,
          ...b,
          ...d,
          ...c,
          ...b,
          ...a,
          ...d,
          ...b,
          ...c,
        )
      }
    }
    const frond = new THREE.BufferGeometry()
    frond.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(vertices, 3),
    )
    frond.computeVertexNormals()
    m.add(frond, ['#44883b', '#217058', '#73a744', '#256446'][i % 4], [0, 0, 0])
  }
}

function vehicle(m: Model, kart = false, color = RED): void {
  const length = kart ? 3.3 : 5.4
  m.box(INK, [0, 0.6, 0], [2.9, 0.4, length])
  m.box(color, [0, 1.1, 0], [2.8, 0.75, length])
  m.box(WHITE, [0, 1.5, -length * 0.3], [0.45, 0.08, length * 0.35])
  for (const x of [-1.55, 1.55])
    for (const z of [-length * 0.32, length * 0.32]) {
      m.add(
        new THREE.CylinderGeometry(0.58, 0.58, 0.5, 16),
        INK,
        [x, 0.65, z],
        [1, 1, 1],
        [0, 0, Math.PI / 2],
      )
      m.add(
        new THREE.CylinderGeometry(0.32, 0.32, 0.035, 12),
        '#a8bdc5',
        [x * 1.17, 0.65, z],
        [1, 1, 1],
        [0, 0, Math.PI / 2],
      )
      m.add(
        new THREE.CylinderGeometry(0.12, 0.12, 0.05, 8),
        INK,
        [x * 1.19, 0.65, z],
        [1, 1, 1],
        [0, 0, Math.PI / 2],
      )
    }
  if (kart) {
    m.box(INK, [0, 1.6, 0.8], [1.25, 1.5, 0.3])
    m.box(color, [0, 1.9, 0.2], [0.9, 0.9, 0.7])
    m.rock(GOLD, [0, 2.65, 0.1], [0.6, 0.6, 0.6])
    m.box(INK, [0, 2.65, -0.42], [0.85, 0.23, 0.15])
    m.box('#a6e7e4', [0, 2.67, -0.505], [0.66, 0.12, 0.04])
    for (const side of [-1, 1]) {
      m.box(
        RED,
        [side * 0.58, 1.94, -0.2],
        [0.3, 0.35, 0.9],
        [0.25, 0, side * 0.25],
      )
      m.rock(INK, [side * 0.52, 1.94, -0.66], [0.2, 0.19, 0.21])
      m.box(
        '#23384c',
        [side * 0.34, 1.31, -0.43],
        [0.45, 0.36, 1.1],
        [-0.18, 0, 0],
      )
    }
    m.box(WHITE, [0, 1.4, 1.6], [3.7, 0.15, 0.5])
    m.add(new THREE.CylinderGeometry(0.61, 0.61, 0.14, 16), INK, [0, 2.65, 0.1])
    for (const side of [-1, 1]) {
      m.box(INK, [side * 1.76, 1.47, 1.6], [0.12, 0.38, 0.64])
      m.box('#596879', [side * 0.82, 0.95, 1.71], [0.7, 0.5, 0.25])
      for (const y of [0.8, 0.93, 1.06])
        m.box(INK, [side * 0.82, y, 1.85], [0.68, 0.06, 0.05])
    }
    m.box('#ff3e20', [0, 0.89, 1.76], [0.44, 0.29, 0.12])
  } else {
    m.box('#23445b', [0, 1.95, 0.25], [2.3, 1.2, 2.55], [-0.08, 0, 0])
    m.box('#3d6077', [0, 2.04, 1.61], [2.17, 0.89, 0.1], [-0.35, 0, 0])
    m.box(INK, [0, 2.36, 2.32], [3.1, 0.13, 0.57], [0.12, 0, 0])
    m.box(INK, [0, 0.66, 2.65], [2.9, 0.35, 0.29])
    for (const side of [-1, 1]) {
      m.box(INK, [side * 1.06, 1.93, 2.29], [0.11, 0.93, 0.22])
      m.box(color, [side * 1.16, 2.04, 1.52], [0.18, 1.11, 0.2], [-0.29, 0, 0])
      m.box(WHITE, [side * 0.36, 2.636, 0.35], [0.28, 0.024, 2.1])
      m.box(INK, [side * 1.39, 0.52, 2.13], [0.62, 0.94, 0.14])
      m.box('#ff4126', [side * 1.02, 1.19, 2.78], [0.69, 0.31, 0.12])
      m.box('#ffcf55', [side * 1.22, 1.19, 2.85], [0.16, 0.27, 0.05])
    }
    m.box(color, [0, 2.55, 0.35], [2.45, 0.15, 2.1])
    m.box(color, [0, 1.95, 0.4], [2.4, 1.3, 0.17])
    m.box('#375c70', [0, 2.04, -1.035], [2.08, 0.78, 0.045])
    for (const side of [-1, 1]) {
      m.box(color, [side * 1.28, 1.95, -0.6], [0.37, 0.2, 0.36])
      m.box('#aac4ca', [side * 1.35, 1.39, 0.35], [0.04, 0.065, 0.32])
      m.box('#365363', [side * 1.17, 2.06, 0.25], [0.04, 0.7, 1.6])
      m.box(color, [side * 1.2, 2.04, 0.4], [0.09, 1.08, 0.1])
    }
    for (const x of [-0.52, -0.26, 0, 0.26, 0.52])
      m.box('#778996', [x, 0.92, -length / 2 - 0.03], [0.12, 0.25, 0.06])
    m.box(INK, [0, 1.38, length * 0.48], [2.75, 0.2, 0.12])
    for (const x of [-1, 1]) {
      m.box(GOLD, [x, 1.2, -length / 2 - 0.02], [0.6, 0.3, 0.1])
      m.box('#ff9275', [x, 1.25, length / 2 + 0.02], [0.6, 0.24, 0.1])
    }
    m.box(WHITE, [0, 1.08, length / 2 + 0.05], [0.7, 0.25, 0.08])
  }
}

/** Build a shallow V hull with a pointed bow, a flat deck and a squared transom. */
function hullGeometry(): THREE.BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  // Each station describes its distance along the keel, gunwale half-width and sheer height.
  for (const [z, width, height] of [
    [-2.55, 0.06, 0.95],
    [-1.6, 0.94, 0.78],
    [-0.55, 1.53, 0.7],
    [0.65, 1.62, 0.7],
    [1.85, 1.03, 0.72],
  ]) {
    const i = positions.length / 3
    positions.push(
      -width,
      height,
      z,
      width,
      height,
      z,
      width * 0.79,
      0.1,
      z,
      0,
      -0.2,
      z,
      -width * 0.79,
      0.1,
      z,
    )
    if (i === 0) continue
    for (let j = 0; j < 5; j++) {
      const next = (j + 1) % 5
      indices.push(
        i - 5 + j,
        i + j,
        i - 5 + next,
        i - 5 + next,
        i + j,
        i + next,
      )
    }
  }
  const last = positions.length / 3 - 5
  for (let j = 1; j < 4; j++)
    indices.push(0, j, j + 1, last, last + j + 1, last + j)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  )
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Build the merged equipment and bodywork used by each vehicle rig. */
export function createRider(id: LevelId): THREE.BufferGeometry {
  const m = new Model()
  if (id === 'car' || id === 'gokart') {
    vehicle(m, id === 'gokart')
    return m.finish()
  }
  if (id === 'boat') {
    m.add(hullGeometry(), '#f4e9c8', [0, 0, 0])
    m.box(RED, [0, 0.76, 0.25], [2.25, 0.18, 2.65])
    m.box(INK, [0, 0.89, 0.35], [1.7, 0.12, 1.65])
    m.box('#88dee2', [0, 1.26, -0.82], [2.08, 0.73, 0.14], [-0.35, 0, 0])
    m.box(RED, [0, 1.32, 0.32], [0.85, 0.88, 0.68])
    m.rock(GOLD, [0, 2.06, 0.26], [0.48, 0.48, 0.48])
    m.add(
      new THREE.CylinderGeometry(0.48, 0.48, 0.11, 16),
      INK,
      [0, 2.07, 0.26],
    )
    m.box(INK, [0, 1.14, 0.76], [1.05, 0.63, 0.27])
    m.box('#40536a', [0, 0.83, 1.94], [0.66, 0.34, 0.55])
    for (const side of [-1, 1]) {
      m.box(WHITE, [side * 0.96, 0.88, 0.26], [0.18, 0.12, 2.51])
      m.box(RED, [side * 0.55, 1.35, -0.05], [0.26, 0.28, 0.7], [0.22, 0, 0])
      m.box(WHITE, [side * 0.26, 1.36, 0.66], [0.13, 0.74, 0.08])
    }
    m.box(INK, [0, 0.43, 1.98], [0.64, 1.02, 0.47])
    return m.finish()
  }
  const snow = id === 'snowboard'
  const surf = id === 'surf'
  const boardRotation: Triple = [0, 0, 0]
  if (id !== 'rollerblade') {
    m.add(
      new THREE.CylinderGeometry(1, 1, 1, 8),
      surf ? GOLD : '#bfff70',
      [0, 0.19, 0],
      snow ? [0.6, 0.19, 2.65] : [0.65, 0.16, surf ? 2.6 : 1.55],
      boardRotation,
    )
    m.box(INK, [0, 0.3, 0], snow ? [1.1, 0.07, 0.9] : [0.8, 0.07, 1.7])
  }
  for (const side of [-1, 1]) {
    const x = side * (snow ? 0.74 : 0.46)
    m.box(INK, [x, 0.5, side * 0.2], [0.6, 0.5, 0.95])
    m.box('#424c78', [x, 1.1, 0.22], [0.63, 1.05, 0.67], [0.3, 0, -side * 0.15])
    m.box(
      '#313857',
      [side * 0.38, 1.85, 0.05],
      [0.7, 1.03, 0.7],
      [-0.38, 0, side * 0.32],
    )
    if (id === 'rollerblade' || id === 'skateboard') {
      for (const z of [-0.35, 0.35])
        m.rock(GOLD, [x, 0.15, z], [0.18, 0.18, 0.18])
    }
    m.box(
      surf ? '#df986e' : RED,
      [side * 1.08, 2.65, 0],
      [0.58, 1.35, 0.65],
      [0.1, 0, side * 0.8],
    )
    m.box(
      surf ? '#df986e' : '#ffc25d',
      [side * 1.63, 2.35, -0.22],
      [0.54, 0.85, 0.6],
      [-0.65, 0, side * 0.45],
    )
    m.rock(INK, [side * 1.8, 2.05, -0.48], [0.34, 0.35, 0.34])
  }
  m.box(surf ? '#3e8da3' : RED, [0, 2.65, 0], [1.4, 1.65, 0.95], [-0.12, 0, 0])
  m.box(WHITE, [0, 2.9, 0.53], [1.42, 0.3, 0.09])
  if (snow) {
    m.box('#ffbb59', [0, 2.7, 0.7], [0.9, 1.05, 0.42])
    m.box(INK, [0, 2.55, 0.94], [0.65, 0.1, 0.05])
  }
  m.rock('#e8ad86', [0, 3.7, -0.12], [0.65, 0.72, 0.63])
  m.rock(surf ? '#493649' : GOLD, [0, 4, -0.05], [0.77, 0.62, 0.74])
  m.box(INK, [0, 3.78, -0.66], [1.05, 0.29, 0.15])
  m.box('#a6f2df', [0, 3.8, -0.76], [0.78, 0.16, 0.03])
  return m.finish()
}

/** Find the red body panels once, so a pooled vehicle can change livery in place. */
export function vehicleColorSetter(
  geometry: THREE.BufferGeometry,
): (color: number) => void {
  const attribute = geometry.getAttribute('color')
  const original = new THREE.Color(RED)
  const red = Math.fround(original.r)
  const green = Math.fround(original.g)
  const blue = Math.fround(original.b)
  const panels: number[] = []
  const tint = new THREE.Color()
  for (let i = 0; i < attribute.count; i++) {
    if (
      attribute.getX(i) === red &&
      attribute.getY(i) === green &&
      attribute.getZ(i) === blue
    ) {
      panels.push(i)
    }
  }
  return (color) => {
    tint.setHex(color)
    for (const i of panels) attribute.setXYZ(i, tint.r, tint.g, tint.b)
    attribute.needsUpdate = true
  }
}

export function createProp(
  kind: ModelKind,
  level: LevelDef,
  compact = false,
): THREE.BufferGeometry {
  const m = new Model()
  const snow = level.id === 'snowboard'
  switch (kind) {
    case 'distantPine':
    case 'pine':
    case 'tree':
      pine(m, snow, kind === 'distantPine')
      break
    case 'palm':
      palm(m, compact)
      break
    case 'rock':
      m.rock(snow ? '#6c82a6' : '#9d7d73', [0, 1, 0], [2.05, 1.5, 1.5])
      m.rock(snow ? '#536a83' : '#786458', [-0.95, 0.4, 0.3], [1.1, 0.6, 1.3])
      if (snow) {
        m.rock('#eff5ff', [0, 1.83, 0], [1.78, 0.76, 1.32])
        m.rock('#d8e7f4', [0.7, 1.22, 0.75], [0.9, 0.45, 0.6])
      }
      break
    case 'distantBuilding':
    case 'building': {
      const coastal = level.id === 'rollerblade'
      const trim = '#fff3d8'
      m.box(coastal ? '#ffd9ac' : '#ffefdf', [0, 4.4, 0], [7, 12.8, 6])
      m.box('#958676', [0, -0.36, 0], [7.2, 1.6, 6.25])
      m.box(trim, [0, 10.75, 0], [7.6, 0.56, 6.55])
      m.box('#7b5648', [0, 11.08, 0], [7.45, 0.18, 6.45])
      m.box('#ad6955', [1.9, 11.6, -1.7], [0.82, 1.5, 0.94])
      if (!coastal) {
        for (const side of [-1, 1])
          m.box(
            '#685358',
            [side * 1.84, 12, 0],
            [4.25, 0.32, 6.45],
            [0, 0, -side * 0.49],
          )
        m.box('#e9cbbb', [0, 11.83, 0], [3.7, 1.52, 6])
      }
      const distant = kind === 'distantBuilding'
      for (const y of [1.98, 5.35, 8.75]) {
        m.box(trim, [0, y - 1.45, 0], [7.38, 0.16, 6.3])
        // Flat window panes avoid hidden faces inside the walls.
        for (const x of [-2.15, 0, 2.15]) {
          m.add(
            new THREE.PlaneGeometry(1.24, 1.98),
            x === 0 && y === 5.35 ? '#ffbc61' : '#345064',
            [x, y, 3.07],
          )
          if (distant) continue
          m.add(new THREE.PlaneGeometry(1.28, 0.1), trim, [x, y + 0.22, 3.11])
          m.box(trim, [x, y - 1.06, 3.2], [1.72, 0.19, 0.44])
        }
        for (const side of [-1, 1]) {
          const yaw: Triple = [0, (side * Math.PI) / 2, 0]
          for (const z of [-1.71, 0, 1.71]) {
            m.add(
              new THREE.PlaneGeometry(1.19, 1.98),
              z === 0 && y === 8.75 ? GOLD : '#284054',
              [side * 3.56, y, z],
              [1, 1, 1],
              yaw,
            )
            if (!distant)
              m.add(
                new THREE.PlaneGeometry(1.2, 0.1),
                trim,
                [side * 3.62, y + 0.21, z],
                [1, 1, 1],
                yaw,
              )
          }
          if (distant) continue
          m.box(trim, [side * 3.96, y - 1.21, 0], [1, 0.18, 5.65])
          m.box(INK, [side * 4.42, y - 0.34, 0], [0.09, 0.08, 5.58])
          for (let i = -3; i <= 3; i++)
            m.add(
              new THREE.PlaneGeometry(0.075, 0.94),
              INK,
              [side * 4.42, y - 0.8, i * 0.88],
              [1, 1, 1],
              yaw,
            )
          if (y === 1.98)
            m.box(
              coastal ? '#df5442' : '#31655c',
              [side * 4.11, 3.26, 0],
              [1.72, 0.14, 5.76],
              [0, 0, -side * 0.35],
            )
        }
      }
      break
    }
    case 'streetlight':
      m.add(
        new THREE.CylinderGeometry(0.09, 0.18, 8.4, 8),
        '#314054',
        [0, 3.96, 0],
      )
      m.add(new THREE.CylinderGeometry(0.23, 0.35, 1.6, 8), INK, [0, 0.7, 0])
      m.box(INK, [1.1, 8.28, 0], [2.38, 0.13, 0.17], [0, 0, 0.21])
      m.rock(INK, [2.34, 8.46, 0], [0.78, 0.22, 0.45])
      m.rock('#ffda87', [2.34, 8.34, 0], [0.6, 0.16, 0.32])
      break
    case 'flag':
      m.box('#505d79', [0, 2.7, 0], [0.14, 5.4, 0.14])
      m.box(RED, [0.75, 4.6, 0], [1.5, 0.85, 0.08])
      m.box(WHITE, [0.75, 4.6, 0.05], [0.35, 0.85, 0.04])
      break
    case 'scrub':
      for (let i = 0; i < 14; i++) {
        const a = i * 2.4
        const leaf = new THREE.ConeGeometry(0.26, 1.6 + Math.sin(a) * 0.6, 4)
        leaf.rotateX(i * 0.1).rotateY(a)
        m.add(leaf, i % 2 ? '#86934a' : '#526f42', [
          Math.sin(a) * 0.55,
          0.51,
          Math.cos(a) * 0.55,
        ])
      }
      break
    case 'outcrop':
      for (let i = 0; i < 5; i++) {
        const radius = 10.4 - i * 1.28
        m.add(
          new THREE.CylinderGeometry(radius * 0.91, radius, 3.9, 8),
          ['#984d33', '#bb6943', '#a95238', '#ca7948', '#e2975b'][i],
          [i * 0.83, i * 3.13, 0],
          [1.15, 1, 0.84],
          [0.04, i * 0.11, -0.08],
        )
      }
      m.rock('#b86d48', [-6.7, 1.4, 6.2], [6, 4, 4.8])
      m.rock('#e09962', [5.6, 0.5, 7.5], [4.8, 2.9, 3.4])
      break
    case 'poplar':
      m.add(new THREE.CylinderGeometry(0.1, 0.39, 8, 6), '#61432d', [0, 3, 0])
      for (let i = 0; i < 3; i++)
        m.rock(
          ['#235333', '#386c32', '#648739'][i],
          [Math.sin(i * 3.6) * 0.73, 5.5 + i * 2.84, 0],
          [2.32 - i * 0.32, 4.31, 2.18 - i * 0.29],
        )
      break
    case 'barrier':
      for (const z of [-4.5, 0, 4.5])
        m.box('#596469', [0, 0.6, z], [0.22, 2.18, 0.22])
      for (const y of [0.48, 0.99, 1.5])
        m.box('#dae0dc', [0, y, 0], [0.42, 0.46, 9.76])
      break
    case 'canopy':
      m.add(
        new THREE.CylinderGeometry(0.27, 0.68, 9, 7),
        '#5c422e',
        [0, 3.4, 0],
      )
      for (let i = 0; i < 7; i++) {
        const a = i * 2.4
        const span = i < 4 ? 2.7 : 4.5
        m.add(
          new THREE.IcosahedronGeometry(1, compact ? 0 : 1),
          [
            '#286548',
            '#417e39',
            '#164e37',
            '#619744',
            '#184833',
            '#256b36',
            '#487b2d',
          ][i],
          [
            Math.sin(a) * span,
            i < 4 ? 9 + Math.cos(a) * 2 : 1.4,
            Math.cos(a) * span,
          ],
          [4.8, i < 4 ? 4.35 : 2.98, 4.6],
        )
      }
      break
    case 'reed':
      for (let i = 0; i < 5; i++)
        m.cone(
          '#658e51',
          [(i - 2) * 0.35, 1.2, (i % 2) * 0.4],
          [0.25, 2.4 + i * 0.3, 0.25],
          3,
        )
      break
    case 'buoy':
      if (level.id === 'boat') {
        // River markers stand on the bank beside the navigable water.
        m.add(
          new THREE.CylinderGeometry(0.22, 0.3, 1.9, 8),
          '#765541',
          [0, 0.95, 0],
        )
        m.add(
          new THREE.CylinderGeometry(0.25, 0.25, 0.42, 8),
          WHITE,
          [0, 1.57, 0],
        )
        m.add(
          new THREE.CylinderGeometry(0.25, 0.25, 0.18, 8),
          RED,
          [0, 1.78, 0],
        )
        break
      }
      m.rock('#ff582c', [0, 0.48, 0], [0.86, 0.92, 0.86])
      m.add(
        new THREE.CylinderGeometry(0.84, 0.89, 0.22, 14),
        WHITE,
        [0, 0.73, 0],
      )
      m.add(new THREE.TorusGeometry(0.19, 0.05, 6, 12), INK, [0, 1.43, 0])
      break
    case 'cone':
      m.box(INK, [0, 0.15, 0], [2.2, 0.3, 2.2])
      m.cone(RED, [0, 1.2, 0], [1, 2.3, 1])
      m.cone(WHITE, [0, 1.65, 0], [0.6, 0.8, 0.6])
      break
    case 'hydrant':
      m.add(new THREE.CylinderGeometry(0.6, 0.72, 2.16, 12), RED, [0, 1.08, 0])
      m.rock(RED, [0, 2.26, 0], [0.72, 0.48, 0.72])
      m.add(new THREE.CylinderGeometry(0.81, 0.81, 0.17, 12), INK, [0, 2.09, 0])
      m.add(
        new THREE.CylinderGeometry(0.36, 0.36, 2.2, 10),
        RED,
        [0, 1.33, 0],
        [1, 1, 1],
        [0, 0, Math.PI / 2],
      )
      break
    case 'barrel':
      m.add(new THREE.CylinderGeometry(1, 1, 2, 16), RED, [0, 1, 0])
      for (const y of [0.3, 1.7])
        m.add(new THREE.CylinderGeometry(1.05, 1.05, 0.18, 16), INK, [0, y, 0])
      break
    case 'crate':
      m.box('#b98559', [0, 1.1, 0], [2.2, 2.2, 2.2])
      m.box('#6f514a', [0, 1.1, 1.12], [0.2, 2.7, 0.06], [0, 0, 0.75])
      m.box('#6f514a', [0, 1.1, -1.12], [0.2, 2.7, 0.06], [0, 0, 0.75])
      break
    case 'log':
      m.add(
        new THREE.CylinderGeometry(0.7, 0.8, 5.7, 7),
        '#78534c',
        [0, 0.8, 0],
        [1, 1, 1],
        [0, 0, Math.PI / 2],
      )
      for (const x of [-2.86, 2.86])
        m.add(
          new THREE.CylinderGeometry(0.61, 0.61, 0.04, 7),
          '#deb68a',
          [x, 0.8, 0],
          [1, 1, 1],
          [0, 0, Math.PI / 2],
        )
      break
    case 'car':
      vehicle(m)
      break
    case 'coin':
      m.add(
        new THREE.CylinderGeometry(0.65, 0.65, 0.18, 20),
        GOLD,
        [0, 0, 0],
        [1, 1, 1],
        [Math.PI / 2, 0, 0],
      )
      for (const side of [-1, 1]) {
        m.add(new THREE.TorusGeometry(0.55, 0.057, 4, 20), '#fff4ae', [
          0,
          0,
          side * 0.1,
        ])
        m.box(
          '#fffae1',
          [0, 0, side * 0.11],
          [0.37, 0.37, 0.05],
          [0, 0, Math.PI / 4],
        )
      }
      break
    case 'ramp': {
      const g = new THREE.BufferGeometry()
      g.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [-1, 0, 2, 1, 0, 2, -1, 1.5, -1, 1, 0, 2, 1, 1.5, -1, -1, 1.5, -1],
          3,
        ),
      )
      g.computeVertexNormals()
      m.add(g, GOLD, [0, 0.04, 0])
      m.box(INK, [0, 0.69, -0.97], [2, 1.44, 0.11])
      for (const side of [-1, 1]) {
        m.box(
          INK,
          [side * 0.91, 0.81, 0.45],
          [0.1, 0.07, 3.27],
          [Math.atan(0.5), 0, 0],
        )
        for (const z of [-0.23, 0.84])
          m.box(
            INK,
            [side * 0.28, 1.09 - z * 0.5, z],
            [0.74, 0.068, 0.32],
            [Math.atan(0.5), -side * 0.6, 0],
          )
      }
      break
    }
    case 'gate':
      for (const x of [-1, 1]) m.box(RED, [x, 4.5, 0], [0.035, 9, 0.5])
      m.box(WHITE, [0, 8.4, 0], [2.06, 1.5, 0.35])
      for (let i = 0; i < 16; i++)
        m.box(
          INK,
          [-0.94 + i * 0.125, 8.4 + (i % 2 ? -0.375 : 0.375), 0.19],
          [0.125, 0.75, 0.04],
        )
      break
    case 'mountain': {
      // An irregular ridgeline and snow boundary read as a massif instead of a cone.
      const faces: number[] = []
      const caps: number[] = []
      const ring = (index: number, upper: boolean): Triple => {
        const angle = (index * Math.PI * 2) / 9
        const radius =
          (0.82 + Math.sin(index * 2.7) * 0.18) * (upper ? 0.42 : 1)
        return [
          Math.cos(angle) * radius,
          upper ? 0.03 + Math.sin(index * 4.2) * 0.095 : -0.5,
          Math.sin(angle) * radius,
        ]
      }
      for (let edge = 0; edge < 9; edge++) {
        const next = (edge + 1) % 9
        const a = ring(edge, false)
        const b = ring(next, false)
        const c = ring(edge, true)
        const d = ring(next, true)
        faces.push(...a, ...c, ...b, ...b, ...c, ...d)
        caps.push(...c, -0.14, 0.54, -0.08, ...d)
      }
      for (const [vertices, tint] of [
        [faces, level.palette.ridgeNear],
        [caps, snow ? '#edf4fc' : level.palette.ridgeNear],
      ] as const) {
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(vertices, 3),
        )
        geometry.computeVertexNormals()
        m.add(geometry, tint, [0, 0, 0])
      }
      m.cone(level.palette.ridgeNear, [0.56, -0.18, 0.08], [0.48, 0.7, 0.46], 5)
      if (snow) m.cone('#d7e5f4', [0.56, 0.065, 0.08], [0.15, 0.22, 0.14], 5)
      break
    }
    case 'chalet':
      m.box('#8b5050', [0, 2.2, 0], [6, 4.4, 5])
      m.box('#534039', [0, -0.42, 0], [6.1, 1.1, 5.1])
      for (const side of [-1, 1]) {
        m.box(
          '#4c342b',
          [side * 1.82, 5.04, 0],
          [4.5, 0.24, 6.25],
          [0, 0, -side * 0.55],
        )
        m.box(
          '#ecf2ff',
          [side * 1.82, 5.38, 0],
          [4.55, 0.52, 6.31],
          [0, 0, -side * 0.55],
        )
        m.box('#ffca5c', [side * 3.01, 2.37, 0], [0.1, 1.62, 2.56])
      }
      for (let i = 0; i < 5; i++)
        m.box('#824939', [0, 4.59 + i * 0.38, 0], [5.81 - i * 1.1, 0.39, 5])
      for (let y = 0.5; y < 4.3; y += 0.55)
        m.box('#683f40', [0, y, 2.54], [6.04, 0.055, 0.035])
      for (const x of [-1.7, 1.7]) {
        m.box('#402e37', [x, 2.5, 2.57], [1.38, 1.74, 0.13])
        m.box(GOLD, [x, 2.5, 2.66], [1.08, 1.44, 0.08])
        m.box('#704545', [x, 2.5, 2.72], [0.08, 1.46, 0.05])
        m.box('#704545', [x, 2.5, 2.72], [1.1, 0.08, 0.05])
        m.box('#eff5ff', [x, 1.62, 2.74], [1.55, 0.16, 0.36])
      }
      m.box('#463a4b', [0, 1.3, 2.54], [1.2, 2.6, 0.1])
      m.box('#c8dcef', [0, 0.15, 2.9], [1.8, 0.3, 1.2])
      m.box('#735566', [1.5, 5.7, 0], [0.7, 2.2, 0.7])
      break
    case 'bridge':
      for (const x of [-16, 16]) {
        m.box('#d36050', [x, 18, 0], [1.8, 40, 1.8])
        m.box('#d36050', [x, 27, 0], [7, 1.2, 1.2])
        for (let i = -7; i <= 7; i++) {
          const end = 6 + Math.pow(Math.abs(i) / 7, 2) * 27
          m.box('#d36050', [x + i * 2, (end + 5) / 2, 0], [0.16, end - 5, 0.16])
        }
      }
      m.box('#7e6579', [0, 5, 0], [65, 1.2, 5])
      break
    case 'grandstand':
      m.box('#767678', [0, -0.84, -2], [17.92, 2.24, 5.84])
      for (let i = 0; i < 5; i++) {
        m.box(i % 2 ? '#c7554b' : '#d6d6c5', [0, 0.8 + i, -i], [18, 1.6, 2])
        for (let j = 0; j < 12; j++)
          m.add(
            new THREE.IcosahedronGeometry(1, 0),
            j % 2 ? '#ffdc75' : '#468eaf',
            [(j - 5.5) * 1.3, 1.9 + i, -i],
            [0.3, 0.45, 0.3],
          )
      }
      for (const x of [-8.5, 8.5]) m.box(INK, [x, 5, -2], [0.2, 10, 0.2])
      m.box('#e9dcc6', [0, 10, -2], [20, 0.4, 8])
      m.box('#315570', [0, 9.68, 1.93], [20, 0.62, 0.19])
      for (const x of [-8.5, 0, 8.5])
        m.box(INK, [x, 9.18, -0.55], [0.15, 0.16, 4.7], [-0.33, 0, 0])
      break
    case 'sail':
      m.rock(WHITE, [0, 0, 0], [2, 0.8, 5])
      m.box(INK, [0, 5, 0], [0.12, 10, 0.12])
      m.add(
        new THREE.CylinderGeometry(0.08, 1, 8.2, 4),
        WHITE,
        [0, 5.47, -1.67],
        [0.31, 1, 1.69],
        [-0.35, 0, 0],
      )
      m.add(
        new THREE.CylinderGeometry(0.08, 1, 6.8, 4),
        '#ff9059',
        [0, 4.23, 1.27],
        [0.24, 1, 1.49],
        [0.29, 0, 0],
      )
      break
    case 'wake':
      m.box('#edf9ee', [-1.4, 0, 0], [0.3, 0.04, 1.8], [0, -0.2, 0])
      m.box('#edf9ee', [1.4, 0, 0], [0.3, 0.04, 1.8], [0, 0.2, 0])
      break
    case 'cloud':
      for (const [position, scale, color] of [
        [[0, 0, 0], [7.5, 1.75, 3.3], '#dfe9f1'],
        [[-3.5, 1.0, 0.2], [3.8, 2.4, 2.8], '#f4f5ef'],
        [[0, 2.2, -0.3], [4.2, 3.3, 3.5], '#f9f7ef'],
        [[3.6, 1.1, 0.4], [3.1, 2.2, 2.6], '#edf2f1'],
        [[-6.1, 0.1, 0.25], [2.6, 1.3, 2.1], '#e7eef2'],
      ] satisfies [Triple, Triple, string][]) {
        m.add(new THREE.SphereGeometry(1, 12, 8), color, position, scale)
      }
      break
  }
  const geometry = m.finish()
  if (COLLIDABLE.has(kind)) {
    // The simulation has one hazard width; paint exactly that hittable footprint.
    geometry.computeBoundingBox()
    const bounds = geometry.boundingBox
    if (bounds) {
      const modelWidth = bounds.max.x - bounds.min.x
      geometry.translate(-(bounds.min.x + bounds.max.x) / 2, 0, 0)
      geometry.scale((2 * OBSTACLE_HALF_WIDTH * WORLD_SCALE) / modelWidth, 1, 1)
    }
  }
  return geometry
}
