/**
 * Shaped ground: hills and valleys beside the Road, in flat steps of one level with cut rock sides. The ground
 * is a mosaic of irregular cells (Voronoi cells of a jittered grid, so edges are ragged and never line up with
 * the grid; some stretches of side lean back, others stand straight) and a Stage stores a whole-number level for the shaped ones only. Everything else keeps following
 * the nearest Road height. Pure data and maths (no three.js); the per-step queries allocate nothing.
 */
import { convexHull, type Obstacle } from './obstacles'
import { makeGroundSample, type GroundSample, type Track } from './track'

/** One height level (m): a Road ramp climbs one, and the ground moves in steps of one. */
export const LEVEL = 2.5
/** Size of the grid the cells are jittered on (m). */
export const GROUND_CELL = 7
/** Highest and lowest level the brush reaches. */
export const MAX_LEVEL = 8
/** Rock keeps this far from the Road's edge (m). */
export const ROCK_GAP = 2
/** Ground under the Road must be this far below it (m), or the Road rests on it. */
const UNDER_ROAD = 1.5
/** How far beyond the painted edge the Road still holds a car up (its edge line, m). */
export const DECK_EDGE = 0.35
/** A step no higher than this (m) is driven over; anything higher is a wall. */
const CLIMB = 0.6
/** The furthest from the Road the ground can be pushed down (m from the centreline): the floor ends at Track.island. */
const PUSH_REACH = 42
/** How far the most slanted rock sides lean (m across per m of height), and the most one step's corner moves. */
const LEAN = 0.95
const LEAN_MAX = 2.6
const NONE = -128

/**
 * How much the rock leans at a corner, in the cells' frame (m across per m up). Changes slowly along a side, so
 * whole stretches slope and others are sheer.
 */
function leanAt(x: number, z: number): number {
  const v = Math.sin(x * 0.13 + 1.7 * Math.sin(z * 0.06)) + Math.sin(z * 0.15 + 1.3 * Math.sin(x * 0.07) + 2)
  return Math.max(0, Math.min(1, v * 1.1 + 0.45)) * LEAN
}

/** Where a corner of the cells sits at each height that meets there, lowest first (in the cells' frame). */
export interface Corner {
  h: number[]
  x: number[]
  z: number[]
}
/** A cell's flat part, and how each of its sides slopes away beyond it. */
interface Face {
  /** Corners of the flat part. */
  pts: Float64Array
  /** Height across each edge. */
  far: Float64Array
}

/** Stored in a Stage. Cells live in a frame turned about the origin, so ROTATE STAGE never re-cuts them. */
export interface GroundData {
  /** Turn of the cells' frame (degrees, the same way as headings). Left out when 0. */
  turn?: number
  /** Runs of cells along a row: [row, first column, count, level]. */
  cells: number[][]
}

const hash = (i: number, j: number, k: number): number => {
  let t = (Math.imul(i, 0x9e3779b1) ^ Math.imul(j, 0x85ebca6b) ^ k) >>> 0
  t = Math.imul(t ^ (t >>> 15), 0xc2b2ae35) >>> 0
  t = Math.imul(t ^ (t >>> 13), 0x27d4eb2f) >>> 0
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296
}
// Kept within the middle 60% of its square, so the nearest point is always one of the 3 x 3 around.
/** A cell's point, in its own frame (m). Mirrored in the shader of render/groundView.ts. */
export const siteX = (i: number, j: number) => (i + 0.2 + 0.6 * hash(i, j, 1)) * GROUND_CELL
export const siteZ = (i: number, j: number) => (j + 0.2 + 0.6 * hash(i, j, 2)) * GROUND_CELL

/** Outline of a cell in its own frame, counter-clockwise in (x, z), and which neighbour each edge is shared with. */
export interface CellShape {
  pts: number[]
  /** Neighbour offset (columns, rows) across the edge that starts at each corner. */
  nb: [number, number][]
}
const shapes = new Map<number, CellShape>()
const keyOf = (i: number, j: number) => (j + 0x8000) * 0x10000 + (i + 0x8000)
const colOf = (k: number) => (k % 0x10000) - 0x8000
const rowOf = (k: number) => Math.floor(k / 0x10000) - 0x8000

export function cellShape(i: number, j: number): CellShape {
  const key = keyOf(i, j)
  const old = shapes.get(key)
  if (old) return old
  const sx = siteX(i, j)
  const sz = siteZ(i, j)
  const R = GROUND_CELL * 2
  let pts = [sx - R, sz - R, sx + R, sz - R, sx + R, sz + R, sx - R, sz + R]
  let nb: [number, number][] = [[0, 0], [0, 0], [0, 0], [0, 0]]
  for (let dj = -2; dj <= 2; dj++) {
    for (let di = -2; di <= 2; di++) {
      if (!di && !dj) continue
      // Keep the side of the halfway line nearer to this cell's point.
      const nx = siteX(i + di, j + dj) - sx
      const nz = siteZ(i + di, j + dj) - sz
      const c = (nx * nx + nz * nz) / 2
      const n = nb.length
      const p2: number[] = []
      const n2: [number, number][] = []
      const side = (k: number) => (pts[k * 2] - sx) * nx + (pts[k * 2 + 1] - sz) * nz - c
      for (let k = 0; k < n; k++) {
        const m = (k + 1) % n
        const a = side(k)
        const b = side(m)
        if (a <= 0) {
          p2.push(pts[k * 2], pts[k * 2 + 1])
          n2.push(nb[k])
        }
        if (a <= 0 !== b <= 0) {
          const t = a / (a - b)
          p2.push(pts[k * 2] + (pts[m * 2] - pts[k * 2]) * t, pts[k * 2 + 1] + (pts[m * 2 + 1] - pts[k * 2 + 1]) * t)
          // Leaving: the new edge runs along the halfway line. Coming back in: the old edge carries on.
          n2.push(a <= 0 ? [di, dj] : nb[k])
        }
      }
      pts = p2
      nb = n2
    }
  }
  const out = { pts, nb }
  shapes.set(key, out)
  return out
}

/** Distance from (x, z) to a cell's outline (0 inside), in its frame. */
function shapeDist(s: CellShape, x: number, z: number): number {
  const p = s.pts
  const n = s.nb.length
  let inside = true
  let best = Infinity
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n
    const ax = p[k * 2]
    const az = p[k * 2 + 1]
    const ex = p[m * 2] - ax
    const ez = p[m * 2 + 1] - az
    if ((x - ax) * ez - (z - az) * ex > 0) inside = false
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)))
    best = Math.min(best, Math.hypot(x - ax - ex * t, z - az - ez * t))
  }
  return inside ? 0 : best
}

/** How far (x, z) is outside the edge from a to b of a counter-clockwise outline (negative inside). */
function beyond(ax: number, az: number, bx: number, bz: number, x: number, z: number): number {
  const ex = bx - ax
  const ez = bz - az
  return ((x - ax) * ez - (z - az) * ex) / (Math.hypot(ex, ez) || 1)
}

/** Turn about the origin the way headings go: (0, 1) becomes (sin, cos). */
function turned(deg: number): { c: number; s: number } {
  const a = (deg * Math.PI) / 180
  return { c: Math.cos(a), s: Math.sin(a) }
}

/** The shaped ground of a built Track: levels, what the Road cuts away, and rock walls. */
export class Ground {
  /** Bounds of the cells held (with a border of unshaped ones). */
  readonly i0: number
  readonly j0: number
  readonly w: number
  readonly h: number
  /** World = the cells' frame turned by these. */
  readonly cos: number
  readonly sin: number
  /** Level of each cell as it stands (after the Road's cut), or -128 where unshaped. */
  private readonly eff: Int8Array
  /** Height of each shaped cell and of the unshaped ones beside them (-Infinity: nothing to hit). */
  private readonly tops: Float32Array
  private readonly walls: (Obstacle | undefined)[]
  /** Made when first asked for; null: flat to its outline. */
  private readonly faces = new Map<number, Face | null>()
  private readonly g = makeGroundSample()
  private ci = 0
  private cj = 0

  constructor(private readonly track: Track, data: GroundData) {
    const { c, s } = turned(data.turn ?? 0)
    this.cos = c
    this.sin = s
    let i0 = Infinity
    let i1 = -Infinity
    let j0 = Infinity
    let j1 = -Infinity
    for (const [j, i, n] of data.cells) {
      i0 = Math.min(i0, i)
      i1 = Math.max(i1, i + n - 1)
      j0 = Math.min(j0, j)
      j1 = Math.max(j1, j)
    }
    this.i0 = i0 - 3
    this.j0 = j0 - 3
    this.w = i1 - i0 + 7
    this.h = j1 - j0 + 7
    const size = this.w * this.h
    this.eff = new Int8Array(size).fill(NONE)
    this.tops = new Float32Array(size).fill(-Infinity)
    this.walls = new Array(size)
    for (const [j, i, n, level] of data.cells) this.eff.fill(level, this.index(i, j), this.index(i, j) + n)
    this.cutForRoad()
    // Heights: shaped cells, then the unshaped ones they touch (a valley's banks).
    const g = makeGroundSample()
    for (let k = 0; k < size; k++) {
      if (this.eff[k] === NONE) continue
      this.tops[k] = this.eff[k] * LEVEL
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const m = k + dj * this.w + di
          if (this.eff[m] !== NONE || this.tops[m] > -Infinity) continue
          const i = this.i0 + (m % this.w)
          const j = this.j0 + Math.floor(m / this.w)
          const x = siteX(i, j)
          const z = siteZ(i, j)
          track.query(x * c + z * s, z * c - x * s, -1, g)
          this.tops[m] = g.height
        }
      }
    }
  }

  private index(i: number, j: number): number {
    return (j - this.j0) * this.w + (i - this.i0)
  }

  /** The Road cuts its own way: no rock within ROCK_GAP of it, and none holding up a Road that is lower. */
  private cutForRoad(): void {
    const t = this.track
    const half = t.width / 2 + ROCK_GAP
    const { cos: c, sin: s, eff } = this
    const cut = (x: number, z: number, r: number, below: number) => {
      const lx = x * c - z * s
      const lz = x * s + z * c
      const far = r + GROUND_CELL * 1.2
      const iA = Math.max(this.i0, Math.floor((lx - far) / GROUND_CELL))
      const iB = Math.min(this.i0 + this.w - 1, Math.floor((lx + far) / GROUND_CELL))
      const jA = Math.max(this.j0, Math.floor((lz - far) / GROUND_CELL))
      const jB = Math.min(this.j0 + this.h - 1, Math.floor((lz + far) / GROUND_CELL))
      for (let j = jA; j <= jB; j++) {
        for (let i = iA; i <= iB; i++) {
          const k = this.index(i, j)
          if (eff[k] === NONE || eff[k] * LEVEL <= below) continue
          if (Math.hypot(siteX(i, j) - lx, siteZ(i, j) - lz) < r || shapeDist(cellShape(i, j), lx, lz) < r) eff[k] = NONE
        }
      }
    }
    for (let k = 0; k < t.n; k++) cut(t.px[k], t.pz[k], half, t.pe[k] - UNDER_ROAD)
    // The whole of a roundabout stands on its own ground.
    for (const j of t.junctions) cut(j.x, j.z, j.reach + ROCK_GAP, -Infinity)
  }

  /** Find the cell under a world point (into ci, cj). */
  private locate(x: number, z: number): void {
    const lx = (x * this.cos - z * this.sin) / GROUND_CELL
    const lz = (x * this.sin + z * this.cos) / GROUND_CELL
    const gi = Math.floor(lx)
    const gj = Math.floor(lz)
    let best = Infinity
    for (let j = gj - 1; j <= gj + 1; j++) {
      for (let i = gi - 1; i <= gi + 1; i++) {
        const dx = siteX(i, j) / GROUND_CELL - lx
        const dz = siteZ(i, j) / GROUND_CELL - lz
        const d = dx * dx + dz * dz
        if (d < best) {
          best = d
          this.ci = i
          this.cj = j
        }
      }
    }
  }

  /** Level of a cell as it stands, or null where the ground isn't shaped (or the Road cuts it away). */
  levelOf(i: number, j: number): number | null {
    if (i < this.i0 || j < this.j0 || i >= this.i0 + this.w || j >= this.j0 + this.h) return null
    const l = this.eff[this.index(i, j)]
    return l === NONE ? null : l
  }

  /**
   * Where corner `k` of a cell sits at each height that meets there. Rock leans back from its foot, so a hill
   * never comes nearer the Road than its outline; the banks of a valley keep their top edge on the outline of
   * the unshaped ground and slope out over the floor. All three cells at a corner work out the same answer.
   */
  corner(i: number, j: number, k: number): Corner {
    const { pts, nb } = cellShape(i, j)
    const vx = pts[k * 2]
    const vz = pts[k * 2 + 1]
    const p = nb[(k + nb.length - 1) % nb.length]
    const q = nb[k]
    const cells = [[i, j], [i + p[0], j + p[1]], [i + q[0], j + q[1]]]
    let plain: number | null = null
    const hs = cells.map(([a, b]) => {
      const l = this.levelOf(a, b)
      if (l !== null) return l * LEVEL
      if (plain === null) {
        this.track.query(...this.toWorld(vx, vz), -1, this.g)
        plain = this.g.height
      }
      return plain
    })
    const h = [...new Set(hs)].sort((a, b) => a - b)
    const x = h.map(() => vx)
    const z = h.map(() => vz)
    const lean = leanAt(vx, vz)
    if (!lean || h.length < 2) return { h, x, z }
    /** Knot `to` is knot `from` moved over the cells in `set`: along the edge two share, or towards the only one's point. */
    const move = (from: number, to: number, set: number[][]) => {
      let tx = siteX(set[0][0], set[0][1])
      let tz = siteZ(set[0][0], set[0][1])
      if (set.length > 1) {
        const s = cellShape(set[0][0], set[0][1])
        const e = s.nb.findIndex(([a, b]) => a === set[1][0] - set[0][0] && b === set[1][1] - set[0][1])
        tx = vx
        tz = vz
        if (e >= 0) {
          for (const m of [e, (e + 1) % s.nb.length]) {
            if (Math.hypot(s.pts[m * 2] - vx, s.pts[m * 2 + 1] - vz) > Math.hypot(tx - vx, tz - vz)) {
              tx = s.pts[m * 2]
              tz = s.pts[m * 2 + 1]
            }
          }
        }
      }
      const dx = tx - x[from]
      const dz = tz - z[from]
      const d = Math.hypot(dx, dz) || 1
      const f = Math.min(lean * Math.abs(h[to] - h[from]), LEAN_MAX, d * 0.45) / d
      x[to] = x[from] + dx * f
      z[to] = z[from] + dz * f
    }
    const ref = plain === null ? 0 : h.indexOf(plain)
    for (let n = ref + 1; n < h.length; n++) move(n - 1, n, cells.filter((_, c) => hs[c] >= h[n]))
    for (let n = ref - 1; n >= 0; n--) move(n + 1, n, cells.filter((_, c) => hs[c] <= h[n]))
    return { h, x, z }
  }

  /** The flat part of a shaped cell. */
  private face(i: number, j: number, k: number): Face | null {
    let f = this.faces.get(k)
    if (f !== undefined) return f
    const s = cellShape(i, j)
    const n = s.nb.length
    const own = this.eff[k] * LEVEL
    const pts = new Float64Array(n * 2)
    const far = new Float64Array(n)
    let moved = false
    for (let e = 0; e < n; e++) {
      const c = this.corner(i, j, e)
      const m = c.h.indexOf(own)
      pts[e * 2] = c.x[m]
      pts[e * 2 + 1] = c.z[m]
      if (Math.abs(c.x[m] - s.pts[e * 2]) + Math.abs(c.z[m] - s.pts[e * 2 + 1]) > 0.01) moved = true
      far[e] = this.tops[k + s.nb[e][1] * this.w + s.nb[e][0]]
    }
    f = moved ? { pts, far } : null
    this.faces.set(k, f)
    return f
  }

  /** Height of the shaped ground at a world point, or null where it isn't shaped. */
  heightAt(x: number, z: number): number | null {
    const l = this.localLevel(x, z)
    if (l === NONE) return null
    const own = l * LEVEL
    const f = this.face(this.ci, this.cj, this.index(this.ci, this.cj))
    if (!f) return own
    // Beyond the flat part: down (or up) the slope of the nearest side.
    const lx = x * this.cos - z * this.sin
    const lz = x * this.sin + z * this.cos
    const p = f.pts
    const o = cellShape(this.ci, this.cj).pts
    const n = f.far.length
    let best = 0
    let h = own
    for (let k = 0; k < n; k++) {
      if (f.far[k] === own) continue
      const m = (k + 1) % n
      const over = beyond(p[k * 2], p[k * 2 + 1], p[m * 2], p[m * 2 + 1], lx, lz)
      if (over <= 0) continue
      const left = Math.max(0, -beyond(o[k * 2], o[k * 2 + 1], o[m * 2], o[m * 2 + 1], lx, lz))
      const t = over / (over + left)
      if (t <= best) continue
      best = t
      h = own + (f.far[k] - own) * t
    }
    return h
  }

  /** Number of the cell under a world point, for wallsNear to leave out. */
  cellAt(x: number, z: number): number {
    return this.localLevel(x, z) === NONE ? -1 : this.index(this.ci, this.cj)
  }

  private localLevel(x: number, z: number): number {
    // Outside the bounds: nothing to look up.
    const gi = Math.floor((x * this.cos - z * this.sin) / GROUND_CELL) - this.i0
    const gj = Math.floor((x * this.sin + z * this.cos) / GROUND_CELL) - this.j0
    if (gi < 1 || gj < 1 || gi >= this.w - 1 || gj >= this.h - 1) return NONE
    this.locate(x, z)
    return this.eff[this.index(this.ci, this.cj)]
  }

  /**
   * Turn a Track query at (x, z) into the ground a car at height `y` meets there. Where the Road runs above
   * a valley, a car level with it is on the Road, and one below it is on the valley floor. True if it is shaped ground.
   */
  under(x: number, z: number, y: number, q: GroundSample): boolean {
    const h = this.heightAt(x, z)
    if (h === null) return false
    const deck = q.offDist <= DECK_EDGE
    if (deck && y > q.height - 1.2) return false
    // Down in a valley is well off the Road, even right beside or under it.
    if (q.height - h > CLIMB) q.offDist = Math.max(q.offDist, this.track.width)
    q.height = h
    q.onIsland = true
    q.roadness = q.wTarmac = q.wDirt = q.wSand = 0
    q.wGrass = 1
    return true
  }

  /**
   * Lists the rock walls a circle might touch in `out` (cells higher than a car at `y` can climb); returns how
   * many. `on` is the cell the car itself is over (cellAt): it is on its way down that one's slope.
   */
  wallsNear(x: number, z: number, r: number, y: number, on: number, out: Obstacle[]): number {
    let count = 0
    const lx = x * this.cos - z * this.sin
    const lz = x * this.sin + z * this.cos
    const iA = Math.max(this.i0, Math.floor((lx - r) / GROUND_CELL) - 1)
    const iB = Math.min(this.i0 + this.w - 1, Math.floor((lx + r) / GROUND_CELL) + 1)
    const jA = Math.max(this.j0, Math.floor((lz - r) / GROUND_CELL) - 1)
    const jB = Math.min(this.j0 + this.h - 1, Math.floor((lz + r) / GROUND_CELL) + 1)
    for (let j = jA; j <= jB; j++) {
      for (let i = iA; i <= iB; i++) {
        const k = this.index(i, j)
        if (this.tops[k] > y + CLIMB && k !== on) out[count++] = this.walls[k] ??= this.wall(i, j, this.tops[k])
      }
    }
    return count
  }

  /** A cell's outline in the world, as something to hit. */
  private wall(i: number, j: number, top: number): Obstacle {
    const s = cellShape(i, j)
    const n = s.nb.length
    let pts: Float64Array = new Float64Array(n * 2)
    const [cx, cz] = this.toWorld(siteX(i, j), siteZ(i, j))
    // Unshaped ground above a valley: its banks slope out over the floor, so a car stops at their foot.
    const bank = this.levelOf(i, j) === null
    let r = 0
    for (let k = 0; k < n; k++) {
      const c = bank ? this.corner(i, j, k) : null
      const [x, z] = this.toWorld(c ? c.x[0] : s.pts[k * 2], c ? c.z[0] : s.pts[k * 2 + 1])
      pts[k * 2] = x
      pts[k * 2 + 1] = z
      r = Math.max(r, Math.hypot(x - cx, z - cz))
    }
    // (Collision wants no dents.)
    if (bank) pts = convexHull(pts)
    return { cx, cz, r, base: top - LEVEL, top, pts, n: pts.length / 2 }
  }

  toWorld(x: number, z: number): [number, number] {
    return [x * this.cos + z * this.sin, z * this.cos - x * this.sin]
  }

  /** Every shaped cell as it stands. */
  forEach(fn: (i: number, j: number, level: number) => void): void {
    for (let k = 0; k < this.eff.length; k++) if (this.eff[k] !== NONE) fn(this.i0 + (k % this.w), this.j0 + Math.floor(k / this.w), this.eff[k])
  }
}

/** Height of the top of the ground or Road at a world point, as seen from above (`g` is scratch). */
export function groundHeight(track: Track, x: number, z: number, g: GroundSample): number {
  track.query(x, z, -1, g)
  if (g.offDist <= DECK_EDGE) return g.height
  return track.ground?.heightAt(x, z) ?? g.height
}

// ── Editing ────────────────────────────────────────────

export type GroundOp = 'lift' | 'push' | 'flatten'

/** Keys of the cells a round brush at a world point covers: at least the one under its middle. */
export function cellsUnder(ground: GroundData | undefined, x: number, z: number, r: number): number[] {
  const { c, s } = turned(ground?.turn ?? 0)
  const lx = x * c - z * s
  const lz = x * s + z * c
  const out: number[] = []
  let near = 0
  let best = Infinity
  const reach = Math.max(r, GROUND_CELL * 1.2)
  for (let j = Math.floor((lz - reach) / GROUND_CELL); j <= Math.floor((lz + reach) / GROUND_CELL); j++) {
    for (let i = Math.floor((lx - reach) / GROUND_CELL); i <= Math.floor((lx + reach) / GROUND_CELL); i++) {
      const d = Math.hypot(siteX(i, j) - lx, siteZ(i, j) - lz)
      if (d <= r) out.push(keyOf(i, j))
      if (d < best) {
        best = d
        near = keyOf(i, j)
      }
    }
  }
  return out.length ? out : [near]
}

/**
 * Move cells one level up or down, or back to unshaped ground. `track` is the Stage as it stood before the
 * stroke, so what each cell moves from is what the player saw. Never touches the Road: rock lifted against it
 * stops at the gap, and ground pushed down under it leaves the Road where it is, above a valley.
 */
export function shapeGround(ground: GroundData | undefined, track: Track, cells: Iterable<number>, op: GroundOp): GroundData | undefined {
  const levels = new Map<number, number>()
  for (const [j, i, n, level] of ground?.cells ?? []) for (let k = 0; k < n; k++) levels.set(keyOf(i + k, j), level)
  const { c, s } = turned(ground?.turn ?? 0)
  const g = makeGroundSample()
  for (const key of cells) {
    if (op === 'flatten') {
      levels.delete(key)
      continue
    }
    const i = colOf(key)
    const j = rowOf(key)
    const lx = siteX(i, j)
    const lz = siteZ(i, j)
    track.query(lx * c + lz * s, lz * c - lx * s, -1, g)
    const flat = Math.round(g.height / LEVEL)
    const was = track.ground?.levelOf(i, j) ?? flat
    const road = roadNear(track, i, j, c, s)
    let to = was + (op === 'lift' ? 1 : -1)
    if (op === 'lift') {
      // In the gap beside the Road: nothing to lift, unless it is a valley floor coming back up.
      if (road < Infinity && to * LEVEL > road - UNDER_ROAD) {
        if (was !== flat) levels.delete(key)
        continue
      }
    } else {
      if (road === -Infinity || Math.abs(g.lateral) > PUSH_REACH) continue
      if (road < Infinity) to = Math.min(to, Math.floor((road - UNDER_ROAD) / LEVEL))
    }
    to = Math.max(-MAX_LEVEL, Math.min(MAX_LEVEL, to))
    // Back where it started: plain ground again.
    if (to === flat && Math.abs(g.height - flat * LEVEL) < 0.01) levels.delete(key)
    else levels.set(key, to)
  }
  if (!levels.size) return undefined
  const runs: number[][] = []
  for (const key of [...levels.keys()].sort((a, b) => a - b)) {
    const i = colOf(key)
    const j = rowOf(key)
    const level = levels.get(key)!
    const last = runs.at(-1)
    if (last && last[0] === j && last[1] + last[2] === i && last[3] === level) last[2]++
    else runs.push([j, i, 1, level])
  }
  return { ...(ground?.turn ? { turn: ground.turn } : {}), cells: runs }
}

/** Lowest Road height within the gap of a cell: Infinity if clear of the Road, -Infinity by a roundabout. */
function roadNear(t: Track, i: number, j: number, c: number, s: number): number {
  const shape = cellShape(i, j)
  const lx = siteX(i, j)
  const lz = siteZ(i, j)
  const x = lx * c + lz * s
  const z = lz * c - lx * s
  const dist = (wx: number, wz: number) => shapeDist(shape, wx * c - wz * s, wx * s + wz * c)
  for (const q of t.junctions) if (dist(q.x, q.z) < q.reach + ROCK_GAP) return -Infinity
  const r = t.width / 2 + ROCK_GAP
  const far2 = (r + GROUND_CELL * 1.2) ** 2
  let low = Infinity
  for (let k = 0; k < t.n; k++) {
    if (t.pe[k] >= low || (t.px[k] - x) ** 2 + (t.pz[k] - z) ** 2 > far2) continue
    if (dist(t.px[k], t.pz[k]) < r) low = t.pe[k]
  }
  return low
}

/** Shaped ground from outside (pasted JSON): only whole, sensible numbers, or undefined. */
export function readGround(raw: unknown): GroundData | undefined {
  const g = raw as GroundData | undefined
  if (!g || !Array.isArray(g.cells)) return undefined
  const cells = g.cells.filter(
    (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isInteger) && Math.abs(r[0]) < 4000 && Math.abs(r[1]) < 4000 && r[2] > 0 && r[2] < 4000 && Math.abs(r[3]) <= MAX_LEVEL,
  )
  const turn = (((Number(g.turn) || 0) % 360) + 360) % 360
  return cells.length ? { ...(turn ? { turn } : {}), cells } : undefined
}
