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
  | 'coin'
  | 'ramp'
  | 'gate'
  | 'mountain'
  | 'cloud'
  | 'bridge'
  | 'chalet'
  | 'grandstand'
  | 'sail'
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

function pine(m: Model, snow: boolean): void {
  m.add(new THREE.CylinderGeometry(0.2, 0.42, 7, 7), '#654653', [0, 3.5, 0])
  for (let i = 0; i < 5; i++) {
    const size = 3.15 - i * 0.54
    m.cone(
      i % 2 ? '#244f54' : '#306963',
      [0, 2.6 + i * 1.3, 0],
      [size, 3.1, size],
    )
    if (snow) {
      m.cone(
        '#f0f6ff',
        [0.08, 3.08 + i * 1.3, 0],
        [size * 0.91, 2.35, size * 0.91],
      )
      // Drooping snow pillows interrupt the tier silhouette and catch afternoon light.
      for (let branch = 0; branch < 3; branch++) {
        const angle = (branch * Math.PI * 2) / 3 + i * 0.75
        m.rock(
          '#d9e8f7',
          [
            Math.cos(angle) * size * 0.65,
            2.05 + i * 1.3,
            Math.sin(angle) * size * 0.65,
          ],
          [size * 0.42, 0.2, size * 0.33],
        )
      }
    }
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
  } else {
    m.box('#92c4cf', [0, 1.95, 0.25], [2.3, 1.2, 2.55], [-0.08, 0, 0])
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
): THREE.BufferGeometry {
  const m = new Model()
  const snow = level.id === 'snowboard'
  switch (kind) {
    case 'pine':
    case 'tree':
      pine(m, snow)
      break
    case 'palm': {
      m.box('#92744f', [0, 4, 0], [0.65, 8, 0.75], [0, 0, 0.1])
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3
        m.add(
          new THREE.ConeGeometry(1, 1, 3),
          i % 2 ? '#4c9d65' : '#24765f',
          [Math.cos(a) * 2, 8, Math.sin(a) * 2],
          [1.25, 4.9, 0.55],
          [Math.cos(a) * 1.1, 0, -Math.sin(a) * 1.1],
        )
      }
      break
    }
    case 'rock':
      m.rock(snow ? '#6c82a6' : '#9d7d73', [0, 1, 0], [2.05, 1.5, 1.5])
      m.rock(snow ? '#536a83' : '#786458', [-0.95, 0.4, 0.3], [1.1, 0.6, 1.3])
      if (snow) {
        m.rock('#eff5ff', [0, 1.83, 0], [1.78, 0.76, 1.32])
        m.rock('#d8e7f4', [0.7, 1.22, 0.75], [0.9, 0.45, 0.6])
      }
      break
    case 'building': {
      const coastal = level.id === 'rollerblade'
      m.box(coastal ? '#e8b483' : '#bc8f9b', [0, 5, 0], [7, 10, 6])
      m.box(coastal ? '#f6d7a5' : '#e7c9c6', [0, 9.8, 0], [7.5, 0.45, 6.5])
      m.cone('#9e5160', [0, 11, 0], [5.7, 2, 5], 4)
      for (const side of [-1, 1])
        for (let y = 2; y < 9; y += 2.5)
          for (const z of [-1.7, 1.7]) {
            m.box('#35445c', [side * 3.52, y, z], [0.08, 1.4, 1.2])
            m.box(WHITE, [side * 3.6, y - 0.8, z], [0.3, 0.15, 1.5])
          }
      break
    }
    case 'streetlight':
      m.box(INK, [0, 3.4, 0], [0.18, 6.8, 0.18])
      m.box(INK, [0.7, 6.8, 0], [1.6, 0.15, 0.18])
      m.box(GOLD, [1.35, 6.65, 0], [0.7, 0.25, 0.5])
      break
    case 'flag':
      m.box('#505d79', [0, 2.7, 0], [0.14, 5.4, 0.14])
      m.box(RED, [0.75, 4.6, 0], [1.5, 0.85, 0.08])
      m.box(WHITE, [0.75, 4.6, 0.05], [0.35, 0.85, 0.04])
      break
    case 'cactus':
      m.box('#4a8669', [0, 2.6, 0], [0.8, 5.2, 0.8])
      for (const s of [-1, 1]) {
        m.box('#4a8669', [s * 0.8, 2.6 + s * 0.5, 0], [1.4, 0.6, 0.7])
        m.box('#4a8669', [s * 1.35, 3.25 + s * 0.5, 0], [0.6, 1.8, 0.6])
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
    case 'cone':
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
      m.box(INK, [0, 0.15, 0], [2.2, 0.3, 2.2])
      m.cone(RED, [0, 1.2, 0], [1, 2.3, 1])
      m.cone(WHITE, [0, 1.65, 0], [0.6, 0.8, 0.6])
      break
    case 'barrel':
    case 'hydrant':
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
        new THREE.CylinderGeometry(0.65, 0.65, 0.18, 8),
        GOLD,
        [0, 0, 0],
        [1, 1, 1],
        [Math.PI / 2, 0, 0],
      )
      m.box('#fff2b4', [0, 0, 0.11], [0.15, 0.7, 0.03])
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
      for (const x of [-0.65, 0, 0.65])
        m.box(INK, [x, 0.81, 0.45], [0.11, 0.07, 2.9], [Math.atan(0.5), 0, 0])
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
      m.cone('#ecf2ff', [0, 5.2, 0], [5.1, 3.1, 4.5], 4)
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
      for (let i = 0; i < 5; i++) {
        m.box(i % 2 ? '#c7554b' : '#d6d6c5', [0, 0.8 + i, -i], [18, 1.6, 2])
        for (let j = 0; j < 12; j++)
          m.rock(
            j % 2 ? '#ffdc75' : '#468eaf',
            [(j - 5.5) * 1.3, 1.9 + i, -i],
            [0.3, 0.45, 0.3],
          )
      }
      for (const x of [-8.5, 8.5]) m.box(INK, [x, 5, -2], [0.2, 10, 0.2])
      m.box('#e9dcc6', [0, 10, -2], [20, 0.4, 8])
      break
    case 'sail':
      m.rock(WHITE, [0, 0, 0], [2, 0.8, 5])
      m.box(INK, [0, 5, 0], [0.12, 10, 0.12])
      m.add(new THREE.ConeGeometry(1, 1, 3), WHITE, [0, 5.4, 0], [3.4, 8, 0.1])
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
