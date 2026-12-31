/**
 * The shared parts every asset recipe is built from: lofted shapes (trunks, cones, rock slabs), rough lumps
 * and tapered limbs, in flat colours with a little variation per face. Pure data and maths, no three.js, so
 * recipes can be built and checked in tests.
 *
 * Metres, ground at y = 0, matching the game's cars (which are drawn at twice life size: about 8 m long).
 */
import { convexHull } from '../sim/obstacles'

export type V3 = [number, number, number]

/** A solid part of an asset: a convex outline on the ground plane, between two heights above the base. */
export interface Solid {
  /** Counter-clockwise x0, z0, x1, z1, ... (convexHull). */
  outline: Float64Array
  bottom: number
  top: number
}

/** One flat-shaded mesh: three corners per triangle, nothing shared. */
export interface Shape {
  positions: Float32Array
  /** Linear RGB per corner, as three.js vertex colours expect. */
  colors: Float32Array
  triangles: number
}

/** A colour, or one chosen per face from its upward tilt (-1..1) and the height of its middle (m). */
export type Paint = string | ((ny: number, y: number) => string)

/** One ring of a loft: height, radius and an optional shift of its centre. */
export interface Ring {
  y: number
  r: number
  x?: number
  z?: number
}

/** The camera looks down at 35 degrees, so faces tilted further under than this are never seen. */
const HIDDEN_BELOW = -Math.cos((35 * Math.PI) / 180)
/** Rock lower than this (m) doesn't widen the solid outline. */
const SOLID_FROM = 0.4

/** Seeded random numbers, 0..1 (mulberry32). */
export function seeded(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

// Icosahedron: 12 corners on the unit sphere and its 20 faces.
const P = (1 + Math.sqrt(5)) / 2
const ICO: V3[] = (
  [[-1, P, 0], [1, P, 0], [-1, -P, 0], [1, -P, 0], [0, -1, P], [0, 1, P], [0, -1, -P], [0, 1, -P], [P, 0, -1], [P, 0, 1], [-P, 0, -1], [-P, 0, 1]] as V3[]
).map(unit)
const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
]

function unit(v: V3): V3 {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** Unit sphere of 20 triangles, or 80 when `fine`. */
function sphere(fine: boolean): { points: V3[]; faces: number[][] } {
  if (!fine) return { points: ICO, faces: ICO_FACES }
  const points = [...ICO]
  const mids = new Map<string, number>()
  const mid = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`
    let i = mids.get(key)
    if (i === undefined) {
      const p = points[a]
      const q = points[b]
      i = points.push(unit([p[0] + q[0], p[1] + q[1], p[2] + q[2]])) - 1
      mids.set(key, i)
    }
    return i
  }
  const faces = ICO_FACES.flatMap(([a, b, c]) => {
    const ab = mid(a, b)
    const bc = mid(b, c)
    const ca = mid(c, a)
    return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]
  })
  return { points, faces }
}

export class Kit {
  /** Random numbers for this asset: the same seed gives the same shape. */
  readonly rand: () => number
  private readonly pos: number[] = []
  private readonly col: number[] = []
  private readonly solids: { xz: number[]; bottom: number; top: number }[] = []

  /** `keepAll`: also keep the faces the camera can't see from above (for parts that turn). */
  constructor(seed: number, private readonly keepAll = false) {
    this.rand = seeded(seed)
  }

  /** A random number between a and b. */
  between(a: number, b: number): number {
    return a + (b - a) * this.rand()
  }

  /** One triangle, turned to face away from `inside`. `vary` lightens or darkens it by up to that share. */
  tri(a: V3, b: V3, c: V3, inside: V3, paint: Paint, vary = 0.08): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-6) return // squashed flat
    const mx = (a[0] + b[0] + c[0]) / 3, my = (a[1] + b[1] + c[1]) / 3, mz = (a[2] + b[2] + c[2]) / 3
    const flip = nx * (mx - inside[0]) + ny * (my - inside[1]) + nz * (mz - inside[2]) < 0
    if (flip) [nx, ny, nz] = [-nx, -ny, -nz]
    // Always draw the random number, so a hidden face doesn't change the colours after it.
    const shade = 1 + (this.rand() * 2 - 1) * vary
    if (!this.keepAll && ny / len < HIDDEN_BELOW) return
    const hex = parseInt((typeof paint === 'string' ? paint : paint(ny / len, my)).slice(1), 16)
    const rgb = [hex >> 16, (hex >> 8) & 255, hex & 255].map((v) => Math.min(1, toLinear(v / 255) * shade))
    this.pos.push(...a, ...(flip ? c : b), ...(flip ? b : c))
    this.col.push(...rgb, ...rgb, ...rgb)
  }

  /**
   * A closed shape through a stack of rings, bottom to top (radius 0 = a point): trunks, cones, rock slabs.
   * `rough` moves each corner by up to that many metres; the lowest ring only moves sideways.
   */
  loft(rings: Ring[], sides: number, paint: Paint, o: { turn?: number; rough?: number; vary?: number } = {}): V3[][] {
    const rough = o.rough ?? 0
    const at = rings.map((g, k) => {
      const n = g.r > 0 ? sides : 1
      return Array.from({ length: n }, (_, i): V3 => {
        const a = (o.turn ?? 0) + (i / n) * Math.PI * 2
        const j = () => (this.rand() * 2 - 1) * rough
        const r = g.r > 0 ? Math.max(g.r * 0.3, g.r + j()) : 0
        const dy = j()
        return [(g.x ?? 0) + Math.sin(a) * r, g.y + (k === 0 ? 0 : dy), (g.z ?? 0) + Math.cos(a) * r]
      })
    })
    for (let k = 0; k + 1 < rings.length; k++) {
      const lo = at[k]
      const hi = at[k + 1]
      const inside = middle([...lo, ...hi])
      for (let i = 0; i < sides; i++) {
        const a = lo[i % lo.length], b = lo[(i + 1) % lo.length]
        const c = hi[(i + 1) % hi.length], d = hi[i % hi.length]
        if (lo.length > 1) this.tri(a, b, hi.length > 1 ? c : d, inside, paint, o.vary)
        if (hi.length > 1) this.tri(a, c, d, inside, paint, o.vary)
      }
    }
    const last = at[at.length - 1]
    if (last.length > 1) {
      const c = middle(last)
      const under: V3 = [c[0], c[1] - 100, c[2]]
      for (let i = 0; i < sides; i++) this.tri(last[i], last[(i + 1) % sides], c, under, paint, o.vary)
    }
    return at
  }

  /**
   * A rough lump: a low-poly ball stretched to `radii` about `centre`, its corners pushed in or out by up to
   * `rough` (a share of the radius) and cut flat where it meets the ground. `rooted` keeps the lower half as
   * wide as the middle, so a rock sits in the ground instead of balancing on it.
   */
  lump(centre: V3, radii: V3, paint: Paint, o: { fine?: boolean; rough?: number; turn?: number; vary?: number; rooted?: boolean } = {}): V3[] {
    const { points, faces } = sphere(o.fine ?? false)
    const c = Math.cos(o.turn ?? 0)
    const s = Math.sin(o.turn ?? 0)
    const at = points.map((p): V3 => {
      const k = 1 + (this.rand() * 2 - 1) * (o.rough ?? 0)
      const spread = o.rooted && p[1] < 0 ? k / (Math.hypot(p[0], p[2]) || 1) : k
      const x = p[0] * radii[0] * spread
      const z = p[2] * radii[2] * spread
      return [centre[0] + x * c + z * s, Math.max(0, centre[1] + p[1] * radii[1] * k), centre[2] - x * s + z * c]
    })
    for (const [i, j, k] of faces) this.tri(at[i], at[j], at[k], centre, paint, o.vary)
    return at
  }

  /** A tapered stick from one point to another (branches). */
  limb(from: V3, to: V3, r0: number, r1: number, paint: Paint, sides = 3): void {
    const d = unit([to[0] - from[0], to[1] - from[1], to[2] - from[2]])
    const side = unit(Math.abs(d[1]) > 0.9 ? [0, d[2], -d[1]] : [d[2], 0, -d[0]])
    const up: V3 = [d[1] * side[2] - d[2] * side[1], d[2] * side[0] - d[0] * side[2], d[0] * side[1] - d[1] * side[0]]
    const ring = (p: V3, r: number) =>
      Array.from({ length: sides }, (_, i): V3 => {
        const a = (i / sides) * Math.PI * 2
        const u = Math.cos(a) * r
        const v = Math.sin(a) * r
        return [p[0] + side[0] * u + up[0] * v, p[1] + side[1] * u + up[1] * v, p[2] + side[2] * u + up[2] * v]
      })
    const lo = ring(from, r0)
    const hi = ring(to, r1)
    const inside = middle([...lo, ...hi])
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      this.tri(lo[i], lo[j], hi[j], inside, paint)
      this.tri(lo[i], hi[j], hi[i], inside, paint)
    }
  }

  /** A block between two four-cornered faces, corners in the same order round each: walls, roofs, awnings. */
  block(lo: V3[], hi: V3[], paint: Paint): void {
    const inside = middle([...lo, ...hi])
    const quad = (a: V3, b: V3, c: V3, d: V3) => {
      this.tri(a, b, c, inside, paint, 0)
      this.tri(a, c, d, inside, paint, 0)
    }
    for (let i = 0; i < 4; i++) quad(lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i])
    quad(hi[0], hi[1], hi[2], hi[3])
    quad(lo[0], lo[1], lo[2], lo[3])
  }

  /**
   * A block with any number of corners: a base outline and a top one, corners in the same order round each
   * (cut rock, steps, spires). The outline must be one its middle can see every corner of.
   */
  slab(lo: V3[], hi: V3[], paint: Paint, vary?: number): void {
    const inside = middle([...lo, ...hi])
    const n = lo.length
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      this.tri(lo[i], lo[j], hi[j], inside, paint, vary)
      this.tri(lo[i], hi[j], hi[i], inside, paint, vary)
    }
    const c = middle(hi)
    for (let i = 0; i < n; i++) this.tri(hi[i], hi[(i + 1) % n], c, [c[0], c[1] - 100, c[2]], paint, vary)
  }

  /** An upright box: the middle of its base, then its width (x), height and depth (z). */
  box(base: V3, [w, h, d]: V3, paint: Paint): void {
    const at = (y: number) => corners(base[0], base[2], w, d).map(([x, z]): V3 => [x, y, z])
    this.block(at(base[1]), at(base[1] + h), paint)
  }

  /** Put a finished shape in, each corner moved by `at` (which may turn and stretch it, but not mirror it). */
  add(shape: Shape, at: (p: V3) => V3): void {
    const p = shape.positions
    for (let i = 0; i < p.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => at([p[i + k], p[i + k + 1], p[i + k + 2]]))
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      if (!this.keepAll && ny / (Math.hypot(nx, ny, nz) || 1) < HIDDEN_BELOW) continue
      this.pos.push(...a, ...b, ...c)
      this.col.push(...shape.colors.subarray(i, i + 9))
    }
  }

  /** Make the ground under these points solid, up to the highest of them. */
  solidAround(points: V3[]): void {
    const top = Math.max(...points.map((p) => p[1]))
    const from = Math.min(SOLID_FROM, top / 2)
    // The lowest corners count only where the shape is still that wide above the ground.
    const tall = points.filter((p) => p[1] >= from)
    this.solids.push({ xz: tall.flatMap((p) => [p[0], p[2]]), bottom: 0, top })
  }

  /** A solid round post at (x, z). */
  solidPost(x: number, z: number, r: number, top: number): void {
    const xz = Array.from({ length: 8 }, (_, i) => [x + Math.sin((i * Math.PI) / 4) * r, z + Math.cos((i * Math.PI) / 4) * r]).flat()
    this.solids.push({ xz, bottom: 0, top })
  }

  /** A solid box, its middle at (x, z), standing on the ground unless it has a `bottom`. */
  solidBox(x: number, z: number, w: number, d: number, top: number, bottom = 0): void {
    this.solids.push({ xz: corners(x, z, w, d).flat(), bottom, top })
  }

  /** The finished asset. `centred` moves the middle of its footprint to the origin (what it turns about). */
  finish(centred = false): { shape: Shape; solids: Solid[]; size: V3; low: number } {
    const lo: V3 = [Infinity, Infinity, Infinity]
    const hi: V3 = [-Infinity, -Infinity, -Infinity]
    this.pos.forEach((v, i) => {
      lo[i % 3] = Math.min(lo[i % 3], v)
      hi[i % 3] = Math.max(hi[i % 3], v)
    })
    const dx = centred ? (lo[0] + hi[0]) / 2 : 0
    const dz = centred ? (lo[2] + hi[2]) / 2 : 0
    const shift = [dx, 0, dz]
    return {
      shape: {
        positions: Float32Array.from(this.pos, (v, i) => v - shift[i % 3]),
        colors: Float32Array.from(this.col),
        triangles: this.pos.length / 9,
      },
      solids: this.solids.map((s) => ({ outline: convexHull(s.xz.map((v, i) => v - (i % 2 ? dz : dx))), bottom: s.bottom, top: s.top })),
      size: [hi[0] - lo[0], hi[1], hi[2] - lo[2]],
      low: lo[1],
    }
  }
}

function corners(x: number, z: number, w: number, d: number): [number, number][] {
  return [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]]
}

function middle(points: V3[]): V3 {
  const m: V3 = [0, 0, 0]
  for (const p of points) for (let i = 0; i < 3; i++) m[i] += p[i] / points.length
  return m
}
