import type { Kit, Paint, Ring, V3 } from '../kit'
import { ROCK } from '../palette'
import { recipe } from '../recipe'

const COLOUR = { label: 'Colour', options: ['red', 'grey', 'sand', 'pale', 'snow'], default: 'red' } as const

const rockPaint =
  (c: keyof typeof ROCK): Paint =>
  (ny) =>
    ny > 0.75 ? ROCK[c].top : ROCK[c].side

/** One rock, or a pile: the biggest first, the rest leaning round it. */
export const boulders = recipe({
  label: 'Boulders',
  group: 'rocks',
  sits: 'ground',
  centred: true,
  settings: {
    size: { label: 'Size', min: 1, max: 4, step: 0.1, default: 2.2 },
    count: { label: 'How many', min: 1, max: 6, step: 1, default: 1 },
    height: { label: 'Height', min: 0.4, max: 1.6, step: 0.05, default: 0.9 },
    rough: { label: 'Roughness', min: 0, max: 0.4, step: 0.02, default: 0.2 },
    colour: COLOUR,
  },
  build(kit, s) {
    const around = kit.between(0, Math.PI * 2)
    for (let i = 0; i < s.count; i++) {
      const r = i === 0 ? s.size : s.size * kit.between(0.35, 0.65)
      const a = around + i * 2.4 + kit.between(-0.3, 0.3)
      const away = i === 0 ? 0 : s.size * 0.85 + r * 0.7
      const h = r * s.height
      const points = kit.lump([Math.sin(a) * away, h * 0.4, Math.cos(a) * away], [r * 1.15, h, r], rockPaint(s.colour), {
        rough: s.rough,
        rooted: true,
        turn: kit.between(0, Math.PI * 2),
      })
      kit.solidAround(points)
    }
  },
})

/** A tall stack of cut slabs, each set back a little from the one below. */
export const rockStack = recipe({
  label: 'Rock stack',
  group: 'rocks',
  sits: 'ground',
  centred: true,
  settings: {
    height: { label: 'Height', min: 3, max: 14, step: 0.5, default: 8 },
    width: { label: 'Width', min: 1.5, max: 6, step: 0.1, default: 3 },
    slabs: { label: 'Slabs', min: 1, max: 5, step: 1, default: 3 },
    taper: { label: 'Taper', min: 0, max: 0.7, step: 0.05, default: 0.4 },
    rough: { label: 'Roughness', min: 0, max: 0.8, step: 0.05, default: 0.35 },
    colour: COLOUR,
  },
  build(kit, s) {
    const each = s.height / s.slabs
    let x = 0
    let z = 0
    for (let i = 0; i < s.slabs; i++) {
      const r = s.width * (1 - (s.taper * i) / Math.max(1, s.slabs - 1))
      const y = i * each
      // Start a slab a little inside the one below, so no gap shows between them.
      const rings: Ring[] = [
        { y: i === 0 ? 0 : y - each * 0.15, r, x, z },
        { y: y + each, r: r * 0.86, x, z },
      ]
      const at = kit.loft(rings, 7, rockPaint(s.colour), { turn: kit.between(0, 1), rough: Math.min(s.rough, each * 0.2) })
      if (i === 0) kit.solidAround([...at[0], ...at[1]].map(([px, , pz]) => [px, s.height, pz]))
      x += kit.between(-0.12, 0.12) * r
      z += kit.between(-0.12, 0.12) * r
    }
  },
})

/** One cut piece of a rock: its outline on the ground (x, z), the height above each corner, and its lean. */
interface Cut {
  at: [number, number][]
  tops: number[]
  /** The top's size as a share of the base's. */
  taper?: number
  /** The outline on the ground, where `at` hangs out over it. */
  base?: [number, number][]
  /** Height its base starts at, for a piece resting on others (m). */
  from?: number
  /** How far the top leans over (x, z). */
  lean?: [number, number]
}

/** The front faces +z. After the rock sheet: tall, plain, columned, leaning, buttressed, wedge, stepped, flat, ramp. */
const CUTS: Record<string, Cut[]> = {
  pillar: [
    { at: [[-2.1, 0.9], [-2.4, -0.7], [-1.2, -2.2], [0.7, -2.4], [2, -1.5], [2.2, 0.6], [0.6, 1.3]], tops: [6, 6.1, 6.4, 7, 6.9, 6.3, 6], taper: 0.84 },
    { at: [[-1.7, 1.9], [-1.9, 0.4], [1.5, 0.4], [1.8, 1.8], [0.2, 2.3]], tops: [5.2, 5.4, 5.2, 4.9, 5], taper: 0.88 },
    { at: [[-2.6, 1.5], [-2.8, -0.6], [-1.6, -0.8], [-1.2, 1.8]], tops: [3.7, 3.9, 3.9, 3.6], taper: 0.92 },
    { at: [[0, 2.7], [0, 1.4], [2.1, 1], [2.3, 2.2]], tops: [2.1, 2.3, 1.8, 1.5], taper: 0.95 },
    { at: [[1.6, 0.7], [1.6, -1], [2.7, -1.1], [2.8, 0.5]], tops: [3.9, 4, 3.8, 3.7], taper: 0.94 },
  ],
  block: [
    { at: [[-2.7, 0.9], [-2.6, -0.8], [-0.4, -2.3], [1.9, -1.7], [2.7, 0.2], [-0.8, 2.3]], tops: [4.6, 4.8, 5.4, 5.7, 5.4, 4.6], taper: 0.94 },
    { at: [[-0.6, 2.4], [-0.6, 0.6], [2.6, -0.4], [2.9, 0.4]], tops: [4.2, 4.4, 4.9, 4.7], taper: 0.95 },
    { at: [[1.6, -0.2], [0.9, -2.2], [2.3, -2], [3.1, 0.1]], tops: [4.6, 4.7, 4.5, 4.4], taper: 0.95 },
  ],
  columns: [
    { at: [[-3, 2.6], [-2.8, -2.6], [2.5, -2.8], [2.3, 2.2]], tops: [5.4, 5.8, 6.2, 5.6], taper: 0.98 },
    { at: [[-3.3, -0.6], [-3.3, -2], [-2.4, -2], [-2.4, -0.6]], tops: [5.4, 5.5, 5.5, 5.4], taper: 0.96 },
    { at: [[-1, 3], [-1, 1.8], [0.4, 1.8], [0.2, 3.1]], tops: [5.3, 5.4, 5.3, 5.2], taper: 0.96 },
    { at: [[0.9, 2.9], [0.8, 1.6], [2.4, 1.5], [2.5, 2.7]], tops: [5.2, 5.4, 5.2, 5], taper: 0.96 },
    { at: [[2, 1.3], [2, 0], [3.1, 0], [3, 1.2]], tops: [5.4, 5.5, 5.4, 5.2], taper: 0.95 },
    { at: [[2.2, -0.5], [2.2, -1.6], [3.3, -1.6], [3.3, -0.6]], tops: [3.4, 3.5, 3.4, 3.3], taper: 0.95 },
    { at: [[2, -1.9], [2, -3], [3, -3], [3.1, -2]], tops: [5.8, 5.9, 5.8, 5.7], taper: 0.96 },
  ],
  leaning: [
    { at: [[-1.7, 1.3], [-1.9, -0.6], [-0.8, -1.9], [1.2, -1.9], [1.5, 0.8], [0.3, 1.9]], tops: [4.9, 4.9, 5, 4.8, 4.6, 4.8], taper: 0.95, lean: [-1.3, 0.2] },
    { at: [[0.2, 1.9], [0.2, -2], [2.6, -1.8], [3.8, -0.2], [3.1, 1.4]], tops: [4.2, 4.4, 4, 3.7, 3.8], taper: 0.74, lean: [-1.2, -0.1] },
    { at: [[2.4, 1.6], [2.8, 0.2], [4.1, -0.2], [3.7, 1.2]], tops: [1.4, 1.5, 1.1, 1], taper: 0.7, lean: [-0.4, 0] },
  ],
  buttress: [
    { at: [[-2.4, 1.6], [-2.6, -1.7], [-1.5, -2.6], [1.8, -2.6], [2.4, -1], [2.1, 1.7]], tops: [5.2, 5.4, 5.7, 5.6, 5.4, 5.1], taper: 0.8 },
    { at: [[-2.4, 2.6], [-2.4, 0.8], [0.1, 0.8], [0.1, 2.7]], tops: [4.2, 4.5, 4.4, 4.1], taper: 0.88, lean: [0.1, -0.3] },
    { at: [[1.2, 1.7], [1.2, -1.2], [3, -1.1], [2.9, 1.3]], tops: [3.7, 4.1, 3.7, 3.4], taper: 0.78, lean: [-0.3, 0] },
    { at: [[0.7, 2.3], [0.7, 1], [2.3, 0.9], [2.2, 2.1]], tops: [2.7, 3.2, 2.9, 2.4], taper: 0.75, lean: [0, -0.3] },
  ],
  wedge: [
    { at: [[-1.9, 1.7], [-1.9, -1.3], [-0.9, -2.3], [1.9, -2.6], [3, -1.7], [1.2, 1.9]], tops: [3.4, 3.6, 3.4, 2.3, 1.9, 2.9], taper: 0.84, lean: [0.1, -0.3] },
    { at: [[-1.9, 2.6], [-1.9, 1], [0.2, 1], [0.2, 2.7]], tops: [2.7, 3, 2.9, 2.6], taper: 0.94, lean: [0.1, -0.4] },
    { at: [[1.7, 0.2], [1.2, -2], [2.9, -2.6], [3.4, -1.4]], tops: [1.8, 2, 1.6, 1.5], taper: 0.84 },
  ],
  steps: [
    { at: [[-2.5, 0], [-2.5, -3], [2.5, -3], [2.5, 0]], tops: [4.4, 5, 5, 4.4], taper: 0.99 },
    { at: [[-2.2, 1.2], [-2.2, -0.4], [2.3, -0.4], [2.3, 1.1]], tops: [3.7, 4, 4, 3.6], taper: 0.98 },
    { at: [[-2.2, 2.1], [-2.2, 0.8], [0.4, 0.8], [0.3, 2]], tops: [3, 3.3, 3.2, 2.9], taper: 0.97 },
    { at: [[-2.1, 3.5], [-2.1, 1.7], [0.2, 1.7], [0.2, 3.5]], tops: [1.6, 1.8, 1.8, 1.6], taper: 0.98 },
  ],
  flat: [
    { at: [[-4.6, 0.2], [-2, -2.3], [-0.6, -2.5], [0.3, -1.8], [3.6, -2.1], [4, -1.5], [4.6, 1.3], [0.4, 2], [-4, 2.6]], tops: [1.3, 1.6, 1.9, 1.8, 1.9, 1.9, 1.6, 1.6, 1.2], taper: 0.97 },
  ],
  ramp: [
    {
      at: [[-5.6, 1.8], [-5.4, -1.8], [-2.2, -2.6], [1.2, -2.5], [4.6, -2], [5.4, -0.6], [4.8, 1.2], [2.6, 1.4], [1.6, 2.6], [-2, 2.2]],
      tops: [0.5, 0.6, 1.9, 3.3, 4.8, 5.1, 4.8, 3.8, 3.3, 1.8],
      base: [[-5.4, 1.7], [-5.2, -1.7], [-2.2, -2.5], [0.8, -2.2], [2.6, -1.4], [3, -0.4], [2.6, 0.8], [1.8, 1.1], [1.2, 2.4], [-2, 2.1]],
    },
    { at: [[-0.4, 3], [-0.4, 1.8], [1.4, 1.6], [1.3, 2.8]], tops: [1.3, 1.6, 1.5, 1.2], taper: 0.9 },
  ],
}

/** After the sheet of snow-topped rocks: a tiered ridge, a chunky boulder, a long slope and a cliff wall. */
const SNOWY: Record<string, Cut[]> = {
  shelf: [
    { at: [[-1.6, -1.8], [-0.4, -6.4], [1.4, -7], [3.2, -5.4], [3.4, -1.4], [1, -0.6]], tops: [4.4, 5, 5.2, 4.9, 4.4, 4.2], taper: 0.92 },
    { at: [[-4.4, 1.7], [-4.2, 0.2], [0.6, -3], [2.9, -1.8], [2.8, 0.2], [-2.6, 3.3]], tops: [3.9, 4, 4.4, 4.4, 4.2, 3.8], taper: 0.95 },
    { at: [[-3, 3], [-0.6, 0.4], [2.4, -0.4], [2.5, 4.4], [0.3, 6.6], [-1.6, 5.4]], tops: [1.8, 2.2, 2.3, 1.6, 1.5, 1.6], taper: 0.96 },
    { at: [[1.6, 0.6], [2.4, -0.6], [3.4, 0], [3.2, 4], [1.8, 5.6]], tops: [1.2, 1.4, 1.2, 0.9, 0.9], taper: 0.95 },
    { at: [[3, -3], [3, -4.6], [4.2, -4.8], [4.1, -3.2]], tops: [3, 3.2, 2.8, 2.6], taper: 0.9 },
    { at: [[2.8, -0.9], [2.8, -2.4], [4, -2.5], [3.8, -1]], tops: [3.7, 3.8, 3.6, 3.5], taper: 0.92 },
  ],
  chunk: [
    { at: [[-2.9, 1.2], [-2.8, -1.8], [-1, -2.9], [1.6, -2.7], [2.9, -0.8], [2.7, 1.3]], tops: [4.9, 5.5, 5.8, 5.2, 4.3, 4.1], taper: 0.82 },
    { at: [[-2.7, 2.1], [-2.3, 0.5], [2.8, 0.2], [2.9, 1.8], [1.2, 2.9], [-1.9, 3]], tops: [2.7, 2.9, 2.6, 2.5, 2.7, 2.8], taper: 0.95 },
    { at: [[-0.9, 1], [2.7, 0.2], [2.7, 1.8], [0, 2.4]], tops: [3.7, 3.7, 3.5, 3.5], from: 2.4, taper: 0.98 },
  ],
  slope: [
    { at: [[-6.4, 2.2], [-6, -2.2], [-1.6, -2.6], [-1.6, 2.1]], tops: [5.8, 6, 4.2, 4], taper: 0.95 },
    { at: [[-1.9, 2.1], [-1.9, -2.6], [2.8, -2.2], [2.8, 1.9]], tops: [4.1, 4.3, 2.4, 2.2], taper: 0.98 },
    { at: [[2.6, 1.9], [2.6, -2.2], [6.6, -1], [6.9, 0.9]], tops: [2.3, 2.5, 0.8, 0.7], taper: 0.98 },
    { at: [[-7.4, 3], [-7.2, -1.8], [-5.6, -1.8], [-1.4, 2.6]], tops: [2.7, 2.8, 2.6, 0.8], taper: 0.96 },
    { at: [[0.2, 2.6], [0.2, 1.7], [0.8, 1.7], [0.8, 2.6]], tops: [1, 1.1, 1, 0.9], taper: 0.9 },
  ],
  cliff: [
    { at: [[-6, 1.4], [-5.2, -1.8], [-2.6, -3], [2.6, -3.2], [6, -2], [6.4, 0.6], [3.4, 2.4], [-3.6, 2.6]], tops: [7.4, 7.5, 7.7, 7.6, 7.3, 7.1, 7.1, 7.3], taper: 0.92 },
    { at: [[-1.6, 1], [-1.4, -1.2], [0.6, -2], [4.2, -1.8], [4.8, 0.2], [3, 1.4]], tops: [9, 9.2, 9.2, 9, 8.8, 8.9], from: 7, taper: 0.97 },
    { at: [[-7.6, 2.5], [-7.2, 0], [-4.9, 0], [-4.7, 2.9]], tops: [5.9, 6.1, 6.1, 5.8], taper: 0.8, lean: [0.4, -0.2] },
    { at: [[-4.7, 3.1], [-4.7, 1.4], [-3.1, 1.4], [-3.2, 3.3]], tops: [7.2, 7.3, 7.2, 7.1], taper: 0.88, lean: [0, -0.3] },
    { at: [[-2.9, 3.4], [-3, 1.6], [-1.5, 1.6], [-1.6, 3.2]], tops: [7, 7.2, 7.1, 6.9], taper: 0.88, lean: [0, -0.3] },
    { at: [[-1.3, 3.4], [-1.3, 1.6], [0.6, 1.6], [0.5, 3.6]], tops: [6.8, 7, 6.9, 6.7], taper: 0.88, lean: [0, -0.3] },
    { at: [[1, 3.7], [1, 1.6], [2.8, 1.6], [2.8, 3.5]], tops: [7, 7.1, 7, 6.9], taper: 0.88, lean: [0, -0.4] },
    { at: [[3.2, 3.1], [3.2, 1.2], [5, 0.9], [5.1, 2.8]], tops: [6.7, 6.9, 6.8, 6.6], taper: 0.88, lean: [-0.1, -0.3] },
    { at: [[5.4, 2.3], [5.2, 0], [7.2, -0.6], [7.4, 1.4]], tops: [6.5, 6.7, 6.5, 6.4], taper: 0.85, lean: [-0.3, -0.1] },
    { at: [[-0.1, 4.2], [-0.1, 3], [1.4, 3], [1.3, 4.1]], tops: [2.9, 3.2, 3.1, 2.8], taper: 0.85, lean: [0, -0.3] },
    { at: [[4.1, 3.4], [4.1, 2.4], [5.2, 2.2], [5.2, 3.2]], tops: [1.7, 1.9, 1.8, 1.6], taper: 0.88 },
  ],
}

function cut(kit: Kit, c: Cut, scale: number, rough: number, paint: Paint): void {
  const n = c.at.length
  const mx = c.at.reduce((t, p) => t + p[0], 0) / n
  const mz = c.at.reduce((t, p) => t + p[1], 0) / n
  const j = () => kit.between(-rough, rough)
  const k = c.taper ?? 1
  const [lx, lz] = c.lean ?? [0, 0]
  const y = c.from ?? 0
  const lo = (c.base ?? c.at).map(([x, z]): V3 => [(x + j()) * scale, y * scale, (z + j()) * scale])
  const hi = c.at.map(([x, z], i): V3 => [(mx + (x - mx) * k + lx + j()) * scale, (c.tops[i] + j()) * scale, (mz + (z - mz) * k + lz + j()) * scale])
  kit.slab(lo, hi, paint)
  // Under an overhang only what stands on the ground is solid.
  if (c.base) kit.solidAround(lo.map(([x, , z], i) => [x, Math.max(1, hi[i][1]), z]))
  else if (!y) kit.solidAround([...lo, ...hi])
}

/** A big rock of cut faces: a few flat-topped pieces standing together. */
export const cutRock = recipe({
  label: 'Cut rock',
  group: 'rocks',
  sits: 'ground',
  centred: true,
  settings: {
    shape: { label: 'Shape', options: ['pillar', 'block', 'columns', 'leaning', 'buttress', 'wedge', 'steps', 'flat', 'ramp', 'shelf', 'chunk', 'slope', 'cliff'], default: 'pillar' },
    size: { label: 'Size', min: 0.5, max: 2, step: 0.1, default: 1 },
    rough: { label: 'Roughness', min: 0, max: 0.2, step: 0.02, default: 0.08 },
    colour: { ...COLOUR, default: 'pale' },
  },
  build(kit, s) {
    for (const c of CUTS[s.shape] ?? SNOWY[s.shape]) cut(kit, c, s.size, s.rough, rockPaint(s.colour))
  },
})
