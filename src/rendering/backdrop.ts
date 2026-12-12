import * as THREE from 'three'
import { lerp, makeRng } from '../core/math'
import type { LevelDef, LevelId } from '../game/types'
import type { RenderQuality } from './quality'

type Point = [number, number, number]
type Random = () => number
const TAU = Math.PI * 2

/** Paints a layer into one triangle buffer, baking its sunlight and aerial haze once. */
class Layer {
  private readonly positions: number[] = []
  private readonly colors: number[] = []
  private readonly paint = new THREE.Color()
  private readonly ab = new THREE.Vector3()
  private readonly ac = new THREE.Vector3()
  private readonly light = new THREE.Vector3(-0.45, 0.8, 0.35).normalize()

  constructor(
    private readonly fog: THREE.Color,
    private readonly haze: number,
  ) {}

  triangle(a: Point, b: Point, c: Point, tint: string) {
    this.ab.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    this.ac.set(c[0] - a[0], c[1] - a[1], c[2] - a[2])
    const sunlight = this.ab.cross(this.ac).normalize().dot(this.light)
    this.paint
      .set(tint)
      .multiplyScalar(0.82 + 0.23 * sunlight)
      .lerp(this.fog, this.haze)
    this.positions.push(...a, ...b, ...c)
    for (let i = 0; i < 3; i++)
      this.colors.push(this.paint.r, this.paint.g, this.paint.b)
  }

  quad(a: Point, b: Point, c: Point, d: Point, tint: string) {
    this.triangle(a, b, c, tint)
    this.triangle(a, c, d, tint)
  }

  // The camera always sees the front, sides and roof of the distant buildings.
  box(
    x: number,
    floor: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    tint: string,
  ) {
    const l = x - width / 2,
      r = x + width / 2,
      t = floor + height,
      f = z + depth / 2,
      b = z - depth / 2
    this.quad([l, floor, f], [r, floor, f], [r, t, f], [l, t, f], tint)
    this.quad([r, floor, f], [r, floor, b], [r, t, b], [r, t, f], tint)
    this.quad([l, floor, b], [l, floor, f], [l, t, f], [l, t, b], tint)
    this.quad([l, t, f], [r, t, f], [r, t, b], [l, t, b], tint)
  }

  /** Stacks elliptical rings from bottom to top for landforms, foliage and towers. */
  rings(
    x: number,
    z: number,
    depthRatio: number,
    sides: number,
    rings: readonly (readonly [height: number, radius: number, tint: string])[],
  ) {
    const point = (y: number, r: number, i: number): Point => [
      x + r * Math.cos((i * TAU) / sides),
      y,
      z + depthRatio * r * Math.sin((i * TAU) / sides),
    ]
    for (let j = 1; j < rings.length; j++) {
      const [bottom, base] = rings[j - 1],
        [top, r, tint] = rings[j]
      for (let i = 0; i < sides; i++) {
        const a = point(bottom, base, i + 1),
          b = point(bottom, base, i),
          c = point(top, r, i),
          d = point(top, r, i + 1)
        if (base > 0) this.triangle(a, b, c, tint)
        if (r > 0) this.triangle(a, c, d, tint)
      }
    }
  }

  finish() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3),
    )
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(this.colors, 3),
    )
    return geometry
  }
}

/** Connects a ridgeline to its foothills, with optional irregular snow across the crest. */
function ridge(
  layer: Layer,
  rng: Random,
  z: number,
  height: (x: number) => number,
  tint: string,
  spacing: number,
  snow?: string,
) {
  const columns: Point[][] = []
  for (let x = -850; x <= 850 + spacing; x += spacing) {
    const h = height(x)
    columns.push([
      [x, h, z],
      [
        x + (rng() - 0.5) * spacing * 0.6,
        h - 4 - rng() * Math.max(4, h * 0.42),
        z + 7 + rng() * 8,
      ],
      [x + (rng() - 0.5) * spacing * 0.7, -100, z + 20 + rng() * 5],
    ])
  }
  for (let i = 1; i < columns.length; i++) {
    const a = columns[i - 1],
      b = columns[i]
    for (let j = 0; j < 2; j++)
      layer.quad(a[j + 1], b[j + 1], b[j], a[j], j === 0 && snow ? snow : tint)
  }
}

/** A single scalloped outline and shaded lower shelf keep adjoining cloud lobes continuous. */
function cloud(
  layer: Layer,
  rng: Random,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  tint: string,
  shade: string,
) {
  const lobes = Array.from({ length: 7 }, (_, i) => ({
    x: ((i - 3) / 3) * 0.77 + (rng() - 0.5) * 0.08,
    r: 0.16 + rng() * 0.19,
    h: (0.45 + rng() * 0.55) * (1 - Math.abs((i - 3) / 3) * 0.6),
  }))
  function section(u: number): Point[] {
    const taper = Math.sqrt(Math.max(0, 1 - u * u))
    const crest = lobes.reduce(
      (peak, l) =>
        Math.max(
          peak,
          l.h * Math.sqrt(Math.max(0, 1 - ((u - l.x) / l.r) ** 2)),
        ),
      0,
    )
    return [
      [x + (u * width) / 2, y + height * taper * (crest + 0.05), z],
      [
        x + (u * width) / 2,
        y + height * taper * (crest * 0.13 - 0.08),
        z + 3 * taper,
      ],
      [
        x + (u * width) / 2,
        y - height * taper * (0.14 + 0.08 * Math.cos(u * 9)),
        z,
      ],
    ]
  }
  let prev = section(-1)
  for (let i = 1; i <= 36; i++) {
    const next = section(i / 18 - 1)
    layer.quad(prev[1], next[1], next[0], prev[0], tint)
    layer.quad(prev[2], next[2], next[1], prev[1], shade)
    prev = next
  }
}

/** A distant sea surface viewed almost edge-on, with a crisp horizontal waterline. */
function water(layer: Layer, z: number, height: number, tint: string) {
  layer.quad(
    [-1000, -115, z + 28],
    [1000, -115, z + 28],
    [1000, height, z],
    [-1000, height, z],
    tint,
  )
}

function house(
  layer: Layer,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  wall: string,
  roof: string,
) {
  layer.box(x, y, z, w, h, w * 0.8, wall)
  layer.rings(x, z, 0.85, 4, [
    [y + h, w * 0.78, roof],
    [y + h + w * 0.3, 0, roof],
  ])
}

interface SceneLayers {
  far: Layer
  near: Layer
  air: Layer
  rng: Random
  mobile: boolean
}

function niseko({ far, near, air, rng, mobile }: SceneLayers) {
  ridge(
    far,
    rng,
    -595,
    (x) => 23 + 9 * Math.sin(x / 68) + rng() * 5,
    '#6a89a2',
    32,
    '#c6dbe6',
  )
  // Yotei's shallow apron rises into a steep, almost symmetrical summit crater.
  const cx = -32,
    z = -530,
    sides = mobile ? 72 : 128
  const snowLine = Array.from(
    { length: sides },
    (_, i) => 52 + 11 * Math.sin(i * 0.81) + rng() * 18,
  )
  const rings = Array.from({ length: 5 }, (_, row) =>
    snowLine.map((snow, i): Point => {
      const h = [-18, 21, snow, 108, 114][row]
      const radius =
        [207, 134, 134 - (snow - 21) * 1.04, 28, 15][row] *
        (1 + 0.047 * Math.sin(i * 1.7) + 0.02 * Math.cos(i * 4.23))
      const a = (TAU * i) / sides
      return [
        cx + Math.cos(a) * radius,
        h + (row === 4 ? Math.sin(i * 1.8) * 1.3 : 0),
        z + Math.sin(a) * radius * 0.5,
      ]
    }),
  )
  for (let row = 1; row < rings.length; row++)
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      far.quad(
        rings[row - 1][j],
        rings[row - 1][i],
        rings[row][i],
        rings[row][j],
        row >= 3
          ? i % 4 === 0 || Math.cos((i * TAU) / sides) < -0.46
            ? '#91b2d6'
            : '#f5f8ff'
          : i % 3 === 0
            ? '#425e88'
            : '#6584ad',
      )
      if (row === 2 && i % 3 !== 1) {
        // The cap drains into narrow snow gullies below the continuous tree line.
        const a = rings[2][i],
          b = rings[2][j],
          low = rings[1][i]
        far.triangle(
          [
            lerp(a[0], b[0], 0.12),
            lerp(a[1], b[1], 0.12),
            lerp(a[2], b[2], 0.12) + 0.4,
          ],
          [
            lerp(a[0], b[0], 0.52),
            lerp(a[1], b[1], 0.52),
            lerp(a[2], b[2], 0.52) + 0.4,
          ],
          [
            lerp(a[0], low[0], 0.76),
            lerp(a[1], low[1], 0.76),
            lerp(a[2], low[2], 0.76) + 1,
          ],
          '#d1deeb',
        )
      }
    }
  const slope = (x: number) => 14 + 11 * Math.sin(x / 64) + 7 * Math.cos(x / 38)
  ridge(near, rng, -399, slope, '#7092a3', 14, '#c9dcea')
  for (let x = -440; x < 440; x += mobile ? 9 : 5) {
    const h = 3 + rng() * 5,
      y = slope(x) - 1
    near.triangle(
      [x - 2.5, y, -398],
      [x + 2.5, y, -398],
      [x, y + h, -398],
      '#456575',
    )
  }
  for (const x of [-245, 141, 350])
    cloud(
      air,
      rng,
      x,
      70 + rng() * 12,
      -610,
      85 + rng() * 42,
      10,
      '#edf4fd',
      '#c6d9e9',
    )
}

function sanFrancisco({ far, near, air, rng, mobile }: SceneLayers) {
  ridge(
    far,
    rng,
    -580,
    (x) => 13 + 15 * Math.cos((x - 168) / 73) + rng() * 2,
    '#827c97',
    19,
  )
  water(near, -440, 2, '#8da4b8')
  const city = ['#77748b', '#897e91', '#708397', '#987e88']
  for (let x = -295; x < 8; x += 10 + rng() * 8) {
    const h = 14 + Math.exp(-((x + 70) ** 2) / 9500) * (32 + rng() * 42),
      w = 8 + rng() * 9
    const z = -460 + rng() * 10
    far.box(x, 1, z, w, h, w * 0.72, city[Math.floor(rng() * 4)])
    if (!mobile)
      for (let y = 8; y < h - 2; y += 5)
        for (let wx = x - w * 0.36; wx < x + w * 0.4; wx += 3.7)
          if (rng() > 0.44)
            far.box(wx, y, z + w * 0.36 + 0.2, 1.3, 1.6, 0.2, '#f7ce99')
  }
  far.box(-62, 2, -438, 21, 34, 16, '#978b9a')
  far.rings(-62, -438, 0.76, 4, [
    [36, 16, '#afa2ac'],
    [105, 1.5, '#c2aea9'],
    [114, 0, '#ae9fa2'],
  ])
  const hill = (x: number) =>
    4 +
    23 * Math.exp(-((x + 196) ** 2) / 3700) +
    13 * Math.exp(-((x - 216) ** 2) / 8000)
  ridge(near, rng, -382, hill, '#877d90', 17)
  for (let i = 0; i < (mobile ? 13 : 27); i++) {
    const x = -256 + rng() * 108
    house(
      near,
      x,
      hill(x) - 1,
      -381,
      3 + rng() * 3,
      3 + rng() * 3,
      '#d6ae9e',
      '#a17679',
    )
  }
  // The cables sag between the portals, and terminate at deck height on both shores.
  const center = 58,
    bz = -370,
    deck = 21,
    steel = '#ad584e'
  near.box(center, deck, bz, 174, 2, 5, '#a87777')
  for (const x of [center - 37, center + 37]) {
    for (const dx of [-2.4, 2.4]) near.box(x + dx, -4, bz, 2.4, 85, 3, steel)
    for (const y of [18, 54, 72, 79]) near.box(x, y, bz, 7, 1.8, 3, steel)
  }
  function cableY(x: number) {
    const u = Math.abs(x - center)
    return u <= 37
      ? 34 + 45 * (u / 37) ** 2
      : deck + 58 * ((84 - u) / 47) ** 1.5
  }
  for (let u = -84; u < 84; u += 4) {
    const x = center + u,
      h = cableY(x),
      next = cableY(x + 4)
    near.quad(
      [x, h - 0.65, bz + 2],
      [x + 4, next - 0.65, bz + 2],
      [x + 4, next + 0.65, bz + 2],
      [x, h + 0.65, bz + 2],
      steel,
    )
    if (u % 8 === 0)
      near.box(
        x,
        deck + 2,
        bz + 1.8,
        0.55,
        Math.max(0, h - deck - 2),
        0.6,
        steel,
      )
  }
  cloud(air, rng, 172, 21, -535, 205, 13, '#eed6cf', '#c4b7bf')
  cloud(air, rng, -270, 39, -551, 142, 9, '#e3c5c0', '#c3aeb6')
  cloud(air, rng, -125, 96, -580, 188, 6, '#f8c8ac', '#deb2a7')
}

function barcelona({ far, near, air, rng, mobile }: SceneLayers) {
  ridge(
    far,
    rng,
    -545,
    (x) => 3 + 38 * Math.exp(-((x + 191) ** 2) / 6000) + rng() * 2,
    '#7fa5ab',
    18,
  )
  water(near, -422, 4, '#80bfce')
  for (let x = -195; x < 182; x += 10 + rng() * 6) {
    const w = 9 + rng() * 10,
      h = 6 + rng() * 12
    far.box(
      x,
      2,
      -462 + rng() * 7,
      w,
      h,
      w * 0.7,
      rng() > 0.48 ? '#dfb29d' : '#c6a39b',
    )
  }
  // Torre Glòries changes from warm masonry to blue glazing below its round cap.
  far.rings(-48, -449, 0.9, 14, [
    [3, 11, '#946e70'],
    [23, 11, '#b7827a'],
    [27, 11, '#947f83'],
    [50, 11, '#527d98'],
    [56, 10.2, '#63879b'],
    [61, 8.7, '#7291a3'],
    [65, 5.7, '#83a1ac'],
    [67, 0, '#a2b6b8'],
  ])
  const basilicaX = 40
  near.box(basilicaX, 5, -403, 44, 21, 18, '#ad846b')
  near.triangle(
    [basilicaX - 23, 24, -393],
    [basilicaX + 23, 24, -393],
    [basilicaX, 49, -393],
    '#b08669',
  )
  for (const [dx, h] of [
    [-20, 50],
    [-12, 65],
    [0, 78],
    [12, 63],
    [20, 51],
  ]) {
    const z = -403 + Math.abs(dx) * 0.18
    near.rings(basilicaX + dx, z, 0.83, 8, [
      [19, 5.5, '#976f5c'],
      [h - 17, 3.3, '#b68d6e'],
      [h - 6, 1.7, '#ae8166'],
      [h - 4, 2.8, '#b69972'],
      [h, 1.3, '#d8bd7b'],
      [h + 2, 0, '#d8bd7b'],
    ])
  }
  for (const dx of [-9, 0, 9]) {
    const x = basilicaX + dx,
      z = -392.5
    near.box(x, 6, z, 5.5, 13, 1, '#94715f')
    near.triangle(
      [x - 2.75, 19, z + 0.5],
      [x + 2.75, 19, z + 0.5],
      [x, 26, z + 0.5],
      '#94715f',
    )
  }
  for (const x of mobile ? [-100, 112] : [-142, -100, 112, 156]) {
    const z = -375 + rng() * 15,
      h = 5 + rng() * 6
    near.box(x, 3, z, h * 1.25, 1.2, 2, '#749ca7')
    near.triangle(
      [x - 0.5, 5, z],
      [x - 0.5, 5 + h, z],
      [x - h * 0.58, 5, z],
      '#fbf3d9',
    )
    near.triangle(
      [x + 0.5, 5, z],
      [x + h * 0.4, 5, z],
      [x + 0.5, 5 + h * 0.74, z],
      '#e2b691',
    )
  }
  for (const x of [-245, -72, 248])
    cloud(
      air,
      rng,
      x,
      76 + rng() * 40,
      -560,
      55 + rng() * 50,
      9 + rng() * 5,
      '#f8f4e6',
      '#d5e2e3',
    )
}

function monza({ far, near, air, rng, mobile }: SceneLayers) {
  ridge(
    far,
    rng,
    -574,
    (x) =>
      42 + 19 * Math.sin(x / 79) + Math.abs(Math.sin(x / 28)) * 16 + rng() * 13,
    '#8596aa',
    19,
    '#e2e9ef',
  )
  const park = (x: number) => 8 + 4 * Math.cos(x / 66)
  ridge(near, rng, -408, park, '#648368', 22)
  for (let x = -480; x < 480; x += (mobile ? 12 : 6) + rng() * 7) {
    const y = park(x),
      poplar = rng() > 0.42,
      h = (poplar ? 19 : 10) + rng() * 8,
      r = (poplar ? 3.2 : 8) + rng() * 2
    const green = rng() > 0.55 ? '#597967' : '#708a67'
    near.box(x, y - 1, -408, 1.6, 6, 2, '#796e63')
    near.rings(x, -408, 0.8, 7, [
      [y + 4, 0, green],
      [y + h * 0.55, r, green],
      [y + h * 0.81, r * 0.83, green],
      [y + h, 0, green],
    ])
  }
  for (const x of [-99, -45]) {
    near.box(x, 4, -370, 51, 12, 13, '#78929a')
    for (let i = 0; i < 4; i++)
      near.box(
        x,
        5 + i * 2.5,
        -362 - i * 1.4,
        50,
        1.2,
        2,
        i % 2 ? '#b6857b' : '#c1c6b9',
      )
    for (const dx of [-22, -8, 8, 22])
      near.box(x + dx, 15, -370, 1.5, 12, 1.5, '#829093')
    near.box(x, 27, -370, 54, 2.4, 18, '#d3cfc0')
  }
  near.box(63, 3, -379, 11, 39, 10, '#c9c1ab')
  for (const y of [8, 21, 34]) near.box(63, y, -379, 11.3, 5, 10.3, '#b47168')
  near.box(63, 42, -379, 18, 6, 14, '#708695')
  near.box(63, 48, -379, 19.5, 2.5, 16, '#ece1c9')
  for (const x of [-226, 80, 304])
    cloud(
      air,
      rng,
      x,
      96 + rng() * 30,
      -617,
      94 + rng() * 48,
      13,
      '#edf4f2',
      '#cbd9df',
    )
}

function amazon({ far, near, air, rng, mobile }: SceneLayers) {
  for (const [layer, z, base, tint] of [
    [far, -566, 43, '#77a996'],
    [far, -485, 28, '#5e9383'],
    [near, -400, 14, '#457764'],
  ] as const) {
    const canopy = (x: number) =>
      base + 7 * Math.sin(x / 57 + z) + 4 * Math.cos(x / 28)
    ridge(layer, rng, z, canopy, tint, 12)
    for (let x = -590; x < 590;) {
      const r = 9 + rng() * 10,
        y = canopy(x) - 3
      layer.rings(x, z + 1, 0.68, mobile ? 6 : 9, [
        [y - 4, r * 0.78, tint],
        [y + 2, r, tint],
        [y + 5 + rng() * 4, r * 0.7, tint],
        [y + 10 + rng() * 2, 0, tint],
      ])
      x += r * (mobile ? 1.7 : 1.3)
    }
  }
  // The tallest kapoks break through the canopy, with broad, asymmetrical crowns.
  for (const [x, h, spread] of [
    [-248, 51, 17],
    [-134, 70, 23],
    [-105, 40, 14],
    [42, 36, 13],
    [126, 58, 21],
    [302, 47, 15],
  ]) {
    const z = -378
    near.box(x, 6, z, 2.7, h - 7, 3, '#657163')
    const lobes = mobile ? 4 : 6
    for (let i = 0; i < lobes; i++) {
      const offset = (i / (lobes - 1) - 0.47) * spread * 1.7
      const y = h - (8 * Math.abs(offset)) / spread + rng() * 5
      const cx = x + offset,
        r = spread * (0.44 + rng() * 0.25)
      near.quad(
        [x - 1.3, h - 19, z],
        [x + 1.3, h - 19, z],
        [cx + 0.8, y, z],
        [cx - 0.8, y, z],
        '#617260',
      )
      near.rings(cx, z + rng() * 3, 0.72, 8, [
        [y - 4, 1, '#53765e'],
        [y, r, '#51765b'],
        [y + 2, r * 1.14, '#5f835f'],
        [y + 5 + rng() * 2, r * 0.75, '#719264'],
        [y + 8, 0, '#739568'],
      ])
    }
  }
  cloud(air, rng, -238, 96, -624, 225, 43, '#e5efdb', '#bfd7c9')
  cloud(air, rng, 156, 107, -613, 247, 80, '#f1f3df', '#c5dbcc')
  cloud(air, rng, 190, 99, -598, 168, 32, '#e3ecd6', '#bfd8c8')
  cloud(air, rng, 71, 95, -595, 93, 24, '#edf2dc', '#c3d8c9')
  cloud(air, rng, 54, 40, -457, 113, 4, '#bbd9c9', '#a5cbbb')
  cloud(air, rng, -192, 31, -445, 154, 5, '#b8d6c8', '#a1c6b8')
}

function nazare({ far, near, air, rng, mobile }: SceneLayers) {
  water(far, -550, 8, '#799caf')
  // A sheer seaward face, terraces above it, and the fort at the very tip.
  const cliff: [number, number][] = [
    [24, 8],
    [31, 28],
    [45, 33],
    [57, 35],
    [76, 37],
    [92, 43],
    [116, 48],
    [147, 52],
    [165, 58],
    [190, 54],
    [225, 68],
    [280, 61],
    [350, 48],
    [455, 40],
    [560, 14],
  ]
  for (let i = 1; i < cliff.length; i++) {
    const [x, y] = cliff[i - 1],
      [nx, ny] = cliff[i],
      z = -415
    const foot = x - 4 + Math.sin(i) * 4,
      nfoot = nx - 4 + Math.sin(i + 1) * 4
    near.quad(
      [foot, -7, z + 12],
      [nfoot, -7, z + 12],
      [nx, ny - 3, z],
      [x, y - 3, z],
      i % 3 ? '#9d8069' : '#b09275',
    )
    // Angled strata run across adjoining faces, tying the cliff into one outcrop.
    for (const fraction of [0.3, 0.66]) {
      const seam = (
        cx: number,
        cy: number,
        footX: number,
        index: number,
      ): Point => {
        const u = fraction + 0.07 * Math.sin(index * 1.35)
        return [lerp(footX, cx, u), lerp(-7, cy - 3, u), z + 13 * (1 - u) + 0.7]
      }
      const a = seam(x, y, foot, i),
        b = seam(nx, ny, nfoot, i + 1)
      near.quad(
        a,
        b,
        [b[0], b[1] + 2.1, b[2]],
        [a[0], a[1] + 1.35, a[2]],
        fraction < 0.5 ? '#877363' : '#bf9f7b',
      )
    }
    near.quad(
      [x, y - 3, z],
      [nx, ny - 3, z],
      [nx + 5, ny, z - 9],
      [x + 5, y, z - 9],
      '#a8a58a',
    )
    if (i > 5)
      for (let j = 0; j < (mobile ? 2 : 5); j++) {
        const u = rng(),
          hx = lerp(x, nx, u) + 5
        house(
          near,
          hx,
          lerp(y, ny, u) - 0.7,
          z - 10 - rng() * 5,
          4 + rng() * 6,
          4 + rng() * 6,
          '#eee2cc',
          '#ad745d',
        )
      }
  }
  near.box(56, 33, -416, 27, 7, 12, '#bd9783')
  near.box(56, 40, -416, 28, 1.2, 13, '#dfc4a1')
  near.rings(51, -416, 0.9, 9, [
    [41, 4.4, '#f0ddc6'],
    [51, 3.7, '#f0ddc6'],
    [56, 3.4, '#b75f52'],
    [60, 3.1, '#ecdbc8'],
    [61, 4.4, '#ae5d52'],
    [65, 3.5, '#8b5350'],
    [68, 0, '#b56458'],
  ])
  for (let i = 0; i < (mobile ? 9 : 19); i++) {
    const x = -310 + rng() * 610,
      y = -1 + rng() * 7,
      w = 15 + rng() * 43
    far.triangle(
      [x - w, y, -446],
      [x + w, y, -446],
      [x + 0.2 * w, y + 0.55 + rng(), -446],
      '#c0d2d3',
    )
  }
  for (const x of [-280, -47, 202])
    cloud(
      air,
      rng,
      x,
      67 + rng() * 40,
      -586,
      128 + rng() * 54,
      7 + rng() * 6,
      '#f4cbb8',
      '#cfadb1',
    )
}

function atlas({ far, near, air, rng, mobile }: SceneLayers) {
  ridge(
    far,
    rng,
    -582,
    (x) =>
      50 + 14 * Math.sin(x / 69) + 19 * Math.abs(Math.cos(x / 37)) + rng() * 20,
    '#b5877d',
    25,
  )
  ridge(
    far,
    rng,
    -496,
    (x) => 29 + 14 * Math.sin(x / 67) + 12 * Math.cos(x / 31) + rng() * 13,
    '#986453',
    20,
  )
  const slope = (x: number) =>
    6 + 23 * Math.exp(-((x - 77) ** 2) / 4800) + 5 * Math.sin(x / 43)
  ridge(near, rng, -401, slope, '#986a50', 14)
  for (const x of [-192, -128, 243]) {
    const y = 21 + rng() * 11,
      r = 34 + rng() * 18
    near.rings(x, -443, 0.5, 8, [
      [-8, r * 1.55, '#ad7e61'],
      [y - 9, r * 0.94, '#b18469'],
      [y, r * 0.9, '#bb906e'],
      [y + 2, 0, '#d2aa82'],
    ])
  }
  // Separate battered corner towers rise above the courtyard walls.
  for (const [x, y, w, h] of [
    [78, 27, 47, 12],
    [91, 36, 18, 10],
    [65, 38, 16, 8],
  ]) {
    near.box(x, y, -396, w, h, 12, '#986347')
  }
  for (const [x, y, h] of [
    [54, 28, 20],
    [70, 37, 18],
    [86, 40, 20],
    [100, 28, 22],
  ]) {
    near.rings(x, -389, 0.9, 4, [
      [y, 7, '#b07b5d'],
      [y + h, 5.8, '#b3734f'],
      [y + h + 0.6, 6.2, '#ddaa81'],
      [y + h + 1, 0, '#d5a381'],
    ])
    for (const dx of [-3.6, 0, 3.6])
      near.box(x + dx, y + h, -387, 1.7, 2.8, 2, '#c69674')
    if (!mobile) near.box(x, y + h - 6, -384.6, 1.4, 3, 1, '#614838')
  }
  near.box(77, 28, -388, 5.4, 6, 1, '#71513d')
  near.triangle(
    [74.3, 34, -387.45],
    [79.7, 34, -387.45],
    [77, 36.8, -387.45],
    '#71513d',
  )
  for (const x of [-229, 73, 318])
    cloud(
      air,
      rng,
      x,
      88 + rng() * 38,
      -607,
      170 + rng() * 72,
      4 + rng() * 4,
      '#f4ca9b',
      '#dbb18e',
    )
}

const recipes = {
  snowboard: niseko,
  skateboard: sanFrancisco,
  rollerblade: barcelona,
  gokart: monza,
  boat: amazon,
  surf: nazare,
  car: atlas,
} satisfies Record<LevelId, (layers: SceneLayers) => void>

/** Each location keeps its terrain between runs. Only drifting cloud position varies. */
export class Backdrop {
  readonly root = new THREE.Group()
  private readonly material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    fog: false,
    side: THREE.DoubleSide,
  })
  private readonly far: THREE.Mesh
  private readonly near: THREE.Mesh
  private readonly air: THREE.Mesh
  private windPhase = 0

  constructor(level: LevelDef, tier: RenderQuality['tier']) {
    const fog = new THREE.Color(level.palette.fog)
    const far = new Layer(fog, 0.34),
      near = new Layer(fog, 0.17),
      air = new Layer(fog, 0.22)
    const seed = Array.from(level.id).reduce(
      (n, c) => Math.imul(n, 31) + c.charCodeAt(0),
      17,
    )
    recipes[level.id]({
      far,
      near,
      air,
      rng: makeRng(seed),
      mobile: tier === 'mobile',
    })
    this.far = new THREE.Mesh(far.finish(), this.material)
    this.near = new THREE.Mesh(near.finish(), this.material)
    this.air = new THREE.Mesh(air.finish(), this.material)
    this.root.add(this.far, this.near, this.air)
  }

  startRun(seed: number) {
    this.windPhase = makeRng(seed)() * TAU
  }

  update(focusX: number, elapsed: number) {
    this.far.position.x = -focusX * 0.08
    this.near.position.x = -focusX * 0.18
    this.air.position.x =
      -focusX * 0.11 + Math.sin(this.windPhase + elapsed * 0.014) * 59
  }

  dispose() {
    this.far.geometry.dispose()
    this.near.geometry.dispose()
    this.air.geometry.dispose()
    this.material.dispose()
    this.root.removeFromParent()
  }
}
