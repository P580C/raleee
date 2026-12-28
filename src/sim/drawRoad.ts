/**
 * Turns a line drawn in the editor into the Road pieces that follow it best.
 *
 * Headings only move in steps of 45 degrees and every piece has a fixed size, so picking the best next piece
 * one at a time soon paints itself into a corner. Instead many piece lists grow along the line side by side:
 * lists that have got equally far are compared with each other and only the closest few carry on.
 *
 * Pure data and maths (no three.js), and the same line always gives the same pieces.
 */
import { pieceLength, pieceTurn, RUN_OUT, walkArc, type Piece, type PieceKind, type Pose, type Turn } from './pieces'
import type { SurfaceName } from './track'

export interface DrawnRoad {
  pieces: Piece[]
  /** The line went on, but the Road had to end early to stay clear of itself. */
  blocked: boolean
}

export interface DrawOptions {
  surface: SurfaceName
  /** Road width (m). */
  width: number
  /**
   * Centreline of the Road being continued, as x, z, e triples per piece, the lead-in first. The last group is
   * the one the drawn Road joins on to.
   */
  kept: number[][]
}

/** Every piece a drawn line can become: level straights and bends. */
const SHAPES: { k: PieceKind; t?: Turn }[] = [
  { k: 'straight' },
  ...(['bend45', 'bend90', 'large90', 'small90'] as const).flatMap((k) => [
    { k, t: 'L' as Turn },
    { k, t: 'R' as Turn },
  ]),
]

/** Spacing of the resampled line (m). */
const STEP = 4
/** Lists that have got equally far along the line (to within this many steps) compete. */
const BUCKET = 2
/** Lists kept in each bucket. */
const BEAM = 12
/** A list further than this from the line is dropped (m). */
const MAX_OFF = 30
/** Cost of each piece (m^3, like the squared distance summed along the line): fewer, longer pieces win ties. */
const PIECE_COST = 30
/** Lines shorter than this add nothing (m). */
const MIN_LINE = 16
/** The Road may stop this far short of the end of the line (m). */
const END_SLACK = 40
/** Stretches of line this far apart along it count as crossing when they come within a Road's width (m). */
const SELF_GAP = 60

interface Node {
  x: number
  z: number
  /** Heading in steps of 45 degrees from the start heading. */
  h: number
  /** How far along the line this list has got (sample index). */
  i: number
  cost: number
  shape: number
  pts: Float64Array
  /** Bounding circle of pts. */
  cx: number
  cz: number
  r: number
  parent: Node | null
}

/** Each shape at each of the eight headings, as x, z offsets from its start. */
interface Template {
  pts: Float64Array
  len: number
  turn: number
}

function templates(startDeg: number): Template[][] {
  return SHAPES.map((s) => {
    const p: Piece = { ...s }
    return Array.from({ length: 8 }, (_, h) => {
      const out: number[] = []
      walkArc({ x: 0, z: 0, deg: (startDeg + h * 45) % 360, e: 0 }, pieceLength(p), pieceTurn(p), 0, (x, z) => out.push(x, z))
      return { pts: Float64Array.from(out), len: pieceLength(p), turn: (pieceTurn(p) / 45 + 8) % 8 }
    })
  })
}

/** The line from the start pose, evenly spaced and with the hand's wobble smoothed out. */
function resample(start: Pose, line: ArrayLike<number>): number[] {
  const out = [start.x, start.z]
  let px = start.x
  let pz = start.z
  let need = STEP
  for (let i = 0; i + 1 < line.length; i += 2) {
    const dx = line[i] - px
    const dz = line[i + 1] - pz
    const d = Math.hypot(dx, dz)
    let at = need
    for (; at <= d; at += STEP) out.push(px + (dx * at) / d, pz + (dz * at) / d)
    need = at - d
    px = line[i]
    pz = line[i + 1]
  }
  const n = out.length / 2
  const smooth = out.slice()
  for (let i = 1; i < n - 1; i++) {
    const w = Math.min(2, i, n - 1 - i)
    let sx = 0
    let sz = 0
    for (let k = -w; k <= w; k++) {
      sx += out[(i + k) * 2]
      sz += out[(i + k) * 2 + 1]
    }
    smooth[i * 2] = sx / (2 * w + 1)
    smooth[i * 2 + 1] = sz / (2 * w + 1)
  }
  return smooth
}

/** Points on a coarse grid, for "is any of these within `reach`?". */
class NearGrid {
  private readonly cells = new Map<number, number[]>()

  constructor(private readonly reach: number) {}

  private static key(i: number, j: number): number {
    return (i + 32768) * 65536 + j + 32768
  }

  add(x: number, z: number): void {
    const key = NearGrid.key(Math.floor(x / this.reach), Math.floor(z / this.reach))
    const c = this.cells.get(key)
    if (c) c.push(x, z)
    else this.cells.set(key, [x, z])
  }

  hits(x: number, z: number): boolean {
    if (!this.cells.size) return false
    const cx = Math.floor(x / this.reach)
    const cz = Math.floor(z / this.reach)
    const r2 = this.reach * this.reach
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        const c = this.cells.get(NearGrid.key(i, j))
        if (!c) continue
        for (let k = 0; k < c.length; k += 2) if ((c[k] - x) ** 2 + (c[k + 1] - z) ** 2 < r2) return true
      }
    }
    return false
  }
}

/** Where the line (n samples) first runs into the kept Road or back over itself, or n if it never does. */
function firstCrossing(P: number[], n: number, road: NearGrid, reach: number): number {
  const own = new NearGrid(reach)
  const gap = Math.ceil(SELF_GAP / STEP)
  for (let i = 0; i < n; i++) {
    if (i >= gap) own.add(P[(i - gap) * 2], P[(i - gap) * 2 + 1])
    if (road.hits(P[i * 2], P[i * 2 + 1]) || own.hits(P[i * 2], P[i * 2 + 1])) return i
  }
  return n
}

/** The pieces that follow `line` (x, z pairs on the ground) best, carrying on from `start`. */
export function drawRoad(start: Pose, line: ArrayLike<number>, o: DrawOptions): DrawnRoad {
  const P = resample(start, line)
  const drawn = P.length / 2
  if ((drawn - 1) * STEP < MIN_LINE) return { pieces: [], blocked: false }

  // The same spacing findOverlaps asks for (a hair more, so rounding can't fall the wrong side of it).
  const reach = o.width + 1.01
  const reach2 = reach * reach
  // The first drawn piece may touch the piece it joins on to; everything after it may not.
  const older = new NearGrid(reach)
  const all = new NearGrid(reach)
  o.kept.forEach((g, k) => {
    for (let i = 0; i < g.length; i += 3) {
      all.add(g[i], g[i + 1])
      if (k < o.kept.length - 1) older.add(g[i], g[i + 1])
    }
  })
  const n = firstCrossing(P, drawn, older, reach)

  const T = templates(start.deg)
  const root: Node = { x: start.x, z: start.z, h: 0, i: 0, cost: 0, shape: -1, pts: new Float64Array(0), cx: 0, cz: 0, r: 0, parent: null }

  /** Do these points run into the drawn Road before `from`, or into the kept Road? */
  const clashes = (pts: Float64Array, cx: number, cz: number, r: number, from: Node): boolean => {
    const road = from === root ? older : all
    for (let k = 0; k < pts.length; k += 2) if (road.hits(pts[k], pts[k + 1])) return true
    for (let a = from.parent; a && a !== root; a = a.parent) {
      const lim = r + a.r + reach
      if ((a.cx - cx) ** 2 + (a.cz - cz) ** 2 > lim * lim) continue
      for (let k = 0; k < pts.length; k += 2) {
        for (let q = 0; q < a.pts.length; q += 2) if ((a.pts[q] - pts[k]) ** 2 + (a.pts[q + 1] - pts[k + 1]) ** 2 < reach2) return true
      }
    }
    return false
  }

  const grow = (from: Node, shape: number): Node | null => {
    const t = T[shape][from.h]
    const m = t.pts.length / 2
    const x = from.x + t.pts[m * 2 - 2]
    const z = from.z + t.pts[m * 2 - 1]
    // How far along the line this gets: the sample nearest the piece's end, within reason for its length.
    const lo = from.i + Math.max(1, Math.round((t.len * 0.6) / STEP))
    const hi = Math.min(n - 1, from.i + Math.round((t.len * 1.8) / STEP))
    let i = -1
    let best = Infinity
    for (let k = Math.min(lo, n - 1); k <= hi; k++) {
      const d = (P[k * 2] - x) ** 2 + (P[k * 2 + 1] - z) ** 2
      if (d < best) {
        best = d
        i = k
      }
    }
    if (i <= from.i || best > MAX_OFF * MAX_OFF) return null
    // Piece and line walked side by side, so cutting a corner off the line costs as much as wandering from it.
    let sum = 0
    const pts = new Float64Array(m * 2)
    const cx = from.x + t.pts[(m >> 1) * 2]
    const cz = from.z + t.pts[(m >> 1) * 2 + 1]
    let r = 0
    for (let k = 0; k < m; k++) {
      const wx = (pts[k * 2] = from.x + t.pts[k * 2])
      const wz = (pts[k * 2 + 1] = from.z + t.pts[k * 2 + 1])
      const f = from.i + ((i - from.i) * (k + 1)) / m
      const a = Math.floor(f)
      const b = Math.min(n - 1, a + 1)
      const lx = P[a * 2] + (P[b * 2] - P[a * 2]) * (f - a)
      const lz = P[a * 2 + 1] + (P[b * 2 + 1] - P[a * 2 + 1]) * (f - a)
      const d = (lx - wx) ** 2 + (lz - wz) ** 2
      if (d > MAX_OFF * MAX_OFF) return null
      sum += d
      r = Math.max(r, Math.hypot(wx - cx, wz - cz))
    }
    const cost = from.cost + (sum / m) * Math.max(t.len, (i - from.i) * STEP) + PIECE_COST
    return { x, z, h: (from.h + t.turn) % 8, i, cost, shape, pts, cx, cz, r, parent: from }
  }

  const buckets: Node[][] = Array.from({ length: Math.floor((n - 1) / BUCKET) + 1 }, () => [])
  buckets[0].push(root)
  const reached: Node[] = []
  for (const bucket of buckets) {
    bucket.sort((a, b) => a.cost - b.cost)
    // Lists that end in the same place and heading have the same future: only the best of them carries on.
    const seen = new Set<number>()
    let kept = 0
    for (const node of bucket) {
      if (kept >= BEAM) break
      const key = ((Math.round(node.x / 3) + 32768) * 65536 + Math.round(node.z / 3) + 32768) * 8 + node.h
      if (seen.has(key)) continue
      // Checked here and not in grow: most lists never get this far.
      if (node.parent && clashes(node.pts, node.cx, node.cz, node.r, node.parent)) continue
      seen.add(key)
      kept++
      if (node !== root) reached.push(node)
      if (node.i >= n - 1) continue
      for (let s = 0; s < SHAPES.length; s++) {
        const next = grow(node, s)
        if (next) buckets[Math.floor(next.i / BUCKET)].push(next)
      }
    }
  }

  // Finish: closest overall, counting any line left over, with room for the run-out after the finish line.
  const left = (a: Node) => (n - 1 - a.i) * STEP
  const total = (a: Node) => {
    let c = a.cost
    for (let k = a.i + 1; k < n; k++) c += ((P[k * 2] - a.x) ** 2 + (P[k * 2 + 1] - a.z) ** 2) * STEP
    return c
  }
  const near = reached.filter((a) => left(a) <= END_SLACK).map((a) => ({ a, c: total(a) }))
  near.sort((p, q) => p.c - q.c)
  const rest = reached.filter((a) => left(a) > END_SLACK).sort((p, q) => q.i - p.i || p.cost - q.cost)
  let end: Node | null = null
  for (const a of [...near.map((p) => p.a), ...rest]) {
    const h = ((start.deg + a.h * 45) * Math.PI) / 180
    const out = new Float64Array(Math.ceil(RUN_OUT / STEP) * 2)
    for (let k = 0; k < out.length; k += 2) {
      out[k] = a.x + Math.sin(h) * STEP * (k / 2 + 1)
      out[k + 1] = a.z + Math.cos(h) * STEP * (k / 2 + 1)
    }
    if (clashes(out, a.x, a.z, RUN_OUT, a)) continue
    end = a
    break
  }

  const pieces: Piece[] = []
  for (let a = end; a && a !== root; a = a.parent) pieces.push({ ...SHAPES[a.shape], surface: o.surface })
  pieces.reverse()
  return { pieces, blocked: n < drawn || !end || left(end) > END_SLACK }
}
