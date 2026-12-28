/**
 * Road mesh generated from Track samples: a flat surface coloured by Surface (no sides: it lies on the
 * floor like a painted strip), white edge lines, a centre line (dashed, solid in corners) and chequered
 * start/finish lines. Everything is merged into one geometry.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  type Object3D,
  ReplaceStencilOp,
  ShadowMaterial,
} from 'three'
import { buildGroundView, cutShapedGround } from './groundView'
import { matte } from './materials'
import { roadSurfaceMaterial } from './roadSurface'
import type { Junction, Track } from '../sim/track'

/**
 * Colours are calibrated so a sunlit road surface shows the design colour on screen under the default
 * look ("Outdoor lite"): tarmac #53555E, stripes #E5F1F0. Lighting darkens and blues them, so the inputs
 * are brighter. Stripes can't get there from albedo alone (white renders #dfe6f0), so they're white with a
 * little emissive. Re-calibrate if the default look changes.
 */
const C = {
  /** Renders as #53555E in the sun. */
  tarmac: new Color('#676466'),
  dirt: new Color('#c39a6b'),
  /** Pale, warm sand: reads clearly against dirt and tarmac. */
  sand: new Color('#ead2a0'),
  checkB: new Color('#26272c'),
}
/** Stripes (edge lines, centre dashes, white chequers): white + emissive renders as #E5F1F0 in the sun. */
const STRIPE_EMISSIVE = '#4c6200'
/** Stripes at night: a dim neutral grey glow, so the lines are just readable in the dark. */
const NIGHT_STRIPE_EMISSIVE = '#3c3c3c'
const WHITE = new Color('#ffffff')
/** Edge line width (m), outside the driving surface. */
const EDGE_W = 0.35
/** Centre line: width, and dash length and gap (m), solid where the Road curves tighter than CORNER_R. */
const DASH_W = 0.35
const DASH_ON = 3.3
const DASH_OFF = 3
const DASH_PERIOD = DASH_ON + DASH_OFF
/** Curves tighter than this radius (m) get a solid centre line instead of dashes. */
const CORNER_R = 90

/** No Surface mosaic: the vertex colour is drawn as it is (see roadSurface.ts). */
const NO_SURF: readonly number[] = [0, 0, 0, 0]
/** Grass: its own colour, darker in the rain. */
const GRASS_SURF: readonly number[] = [0, 0, 0, -1]
/** All one Surface, drawn as the mosaic (puddles and all): tarmac, dirt, sand. */
const ONE_SURF: readonly (readonly number[])[] = [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]]

class GeoBuilder {
  pos: number[] = []
  col: number[] = []
  /** Per vertex: tarmac, dirt, sand weights and the mosaic flag (roadSurface.ts). */
  surf: number[] = []

  tri(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
    c1: Color, c2: Color, c3: Color,
    s1 = NO_SURF, s2 = NO_SURF, s3 = NO_SURF,
  ): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz)
    this.col.push(c1.r, c1.g, c1.b, c2.r, c2.g, c2.b, c3.r, c3.g, c3.b)
    this.surf.push(...s1, ...s2, ...s3)
  }

  build(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    g.setAttribute('surf', new BufferAttribute(new Float32Array(this.surf), 4))
    g.computeVertexNormals()
    return g
  }
}

/** Half-width (samples, ~1 m each) of the visual Surface colour blend. */
const VISUAL_BLEND = 10

/** A box-smoothed copy of per-sample weights (wrapping on a closed Road). */
function smoothWeights(w: Float32Array, closed: boolean, half: number): Float32Array {
  const n = w.length
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    let cnt = 0
    for (let k = -half; k <= half; k++) {
      let j = i + k
      if (closed) j = (j + n) % n
      else if (j < 0 || j >= n) continue
      sum += w[j]
      cnt++
    }
    out[i] = sum / cnt
  }
  return out
}

export interface TrackViewOptions {
  /** false: leave out the start and finish lines (Free Roam's streamed chunks of Road). */
  chequers?: boolean
  /** false: leave out the ground shadow catcher (Free Roam draws one for its whole window). */
  ground?: boolean
  /** Draw only the segments from sample `from` up to (not including) `to`: a chunk of Road built with a
   *  few metres of its neighbours either side, so Surface colours and the line's shape join up. */
  from?: number
  to?: number
  /** Added to the distance along this Road when spacing the centre dashes (keeps them in step across chunks). */
  dashOffset?: number
}

export function buildTrackView(track: Track, opts: TrackViewOptions = {}): Group {
  const group = new Group()
  const road = new GeoBuilder()
  const lines = new GeoBuilder()
  let geo = road
  const n = track.n
  const segs = track.closed ? n : n - 1
  const half = track.width / 2
  const tmp1 = new Color()
  const tmp2 = new Color()

  const rx = (i: number) => -track.tz[i]
  const rz = (i: number) => track.tx[i]

  // Inside a roundabout the ring and arms are drawn whole (below), so the plain road band skips it.
  const inJunction = new Uint8Array(n)
  for (const j of track.junctions) {
    const r2 = (j.reach - 0.05) ** 2
    for (let i = 0; i < n; i++) if ((track.px[i] - j.x) ** 2 + (track.pz[i] - j.z) ** 2 < r2) inJunction[i] = 1
  }
  let skipJunctions = true

  /**
   * Strip between lateral offsets/heights A and B along every segment.
   * Normal = (B - A) × forward, so A=left→B=right faces up, top→bottom on the right faces out.
   */
  const strip = (
    latA: number,
    yA: number,
    latB: number,
    yB: number,
    color: (i: number, out: Color) => Color,
    filter?: (i: number) => boolean,
    surfAt?: (i: number) => readonly number[],
  ) => {
    const i0 = Math.max(0, opts.from ?? 0)
    const i1 = Math.min(segs, opts.to ?? segs)
    for (let i = i0; i < i1; i++) {
      if (filter && !filter(i)) continue
      const j = (i + 1) % n
      if (skipJunctions && (inJunction[i] || inJunction[j])) continue
      const ci = color(i, tmp1)
      const cj = color(j, tmp2)
      const ei = track.pe[i]
      const ej = track.pe[j]
      const aix = track.px[i] + rx(i) * latA
      const aiz = track.pz[i] + rz(i) * latA
      const bix = track.px[i] + rx(i) * latB
      const biz = track.pz[i] + rz(i) * latB
      const ajx = track.px[j] + rx(j) * latA
      const ajz = track.pz[j] + rz(j) * latA
      const bjx = track.px[j] + rx(j) * latB
      const bjz = track.pz[j] + rz(j) * latB
      const si = surfAt ? surfAt(i) : NO_SURF
      const sj = surfAt ? surfAt(j) : NO_SURF
      geo.tri(aix, ei + yA, aiz, bix, ei + yB, biz, ajx, ej + yA, ajz, ci, ci, cj, si, si, sj)
      geo.tri(bix, ei + yB, biz, bjx, ej + yB, bjz, ajx, ej + yA, ajz, ci, cj, cj, si, sj, sj)
    }
  }

  const solid = (c: Color) => (_i: number, out: Color) => out.copy(c)
  // Where the Surface changes, the drawn weights cross over across about 2 x VISUAL_BLEND metres (the
  // physics blend is much shorter); the road shader turns that into a ragged edge of Voronoi cells.
  const visTarmac = smoothWeights(track.wt, track.closed, VISUAL_BLEND)
  const visDirt = smoothWeights(track.wd, track.closed, VISUAL_BLEND)
  const visSand = smoothWeights(track.ws, track.closed, VISUAL_BLEND)
  const roadColor = (i: number, out: Color) => {
    const a = visTarmac[i]
    const b = visDirt[i]
    const c = visSand[i]
    return out.setRGB(
      C.tarmac.r * a + C.dirt.r * b + C.sand.r * c,
      C.tarmac.g * a + C.dirt.g * b + C.sand.g * c,
      C.tarmac.b * a + C.dirt.b * b + C.sand.b * c,
    )
  }
  // The same weights drive the Voronoi Surface mosaic (roadSurface.ts) on the top and sides of the slab.
  const surfs: number[][] = []
  for (let i = 0; i < n; i++) surfs.push([visTarmac[i], visDirt[i], visSand[i], 1])
  const surfAt = (i: number) => surfs[i]

  const outer = half + EDGE_W

  // Road surface.
  strip(-half, 0.025, half, 0.025, roadColor, undefined, surfAt)

  // Stripes go in their own mesh: edge lines, then the centre line on tarmac (dashed, solid in corners).
  geo = lines
  strip(half, 0.02, outer, 0.02, solid(WHITE))
  strip(-outer, 0.02, -half, 0.02, solid(WHITE))
  centreLine(track, lines, opts, inJunction)

  // Chequered start and finish lines across the road.
  const chequer = (at: number) => {
    const cols = 8
    for (let k = 0; k < cols; k++) {
      const a = -half + (k * track.width) / cols
      const b = a + track.width / cols
      for (let row = 0; row < 2; row++) {
        const i0 = (at + row) % n
        const white = (k + row) % 2 === 0
        geo = white ? lines : road
        strip(a, 0.04, b, 0.04, solid(white ? WHITE : C.checkB), (i) => i === i0)
      }
    }
  }
  skipJunctions = false
  if (opts.chequers !== false) {
    chequer(track.startIdx)
    if (track.finishIdx !== track.startIdx) chequer(track.finishIdx)
  }
  skipJunctions = true

  for (const j of track.junctions) buildJunction(j, half, road, lines)

  const roadMesh = new Mesh(road.build(), roadSurfaceMaterial(C))
  roadMesh.receiveShadow = true
  roadMesh.castShadow = true
  const lineMat = matte({ color: WHITE, emissive: STRIPE_EMISSIVE })
  // At night (weatherView) the lines keep a faint neutral glow, like reflective paint, instead of the
  // daytime yellow-green that balances the sun.
  lineMat.userData.nightEmissive = NIGHT_STRIPE_EMISSIVE
  const lineMesh = new Mesh(lines.build(), lineMat)
  lineMesh.receiveShadow = true
  group.add(roadMesh, lineMesh)

  if (opts.ground !== false) {
    group.add(buildGroundShadow(track))
    const shaped = buildGroundView(track)
    if (shaped) group.add(shaped)
  }
  return group
}

/**
 * Where the Road is a corner (per sample): curvature, averaged over a few metres, tighter than CORNER_R.
 * Short gaps between corners are filled and very short corners dropped, so the line doesn't flicker
 * between solid and dashed through an S-bend or a wobble in a spline.
 */
function cornerFlags(track: Track): Uint8Array {
  const n = track.n
  const curv = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = track.closed ? (i - 1 + n) % n : Math.max(0, i - 1)
    const b = track.closed ? (i + 1) % n : Math.min(n - 1, i + 1)
    if (a === b) continue
    const cross = track.tx[a] * track.tz[b] - track.tz[a] * track.tx[b]
    const dot = track.tx[a] * track.tx[b] + track.tz[a] * track.tz[b]
    let ds = track.ps[b] - track.ps[a]
    if (ds <= 0) ds += track.length
    curv[i] = Math.abs(Math.atan2(cross, dot)) / Math.max(1e-3, ds)
  }
  const at = (i: number) => (track.closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i)))
  // Average over about ±3 m.
  const step = n > 1 ? Math.max(0.1, track.length / (n - 1)) : 1
  const w = Math.max(1, Math.round(3 / step))
  const flag = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let k = -w; k <= w; k++) sum += curv[at(i + k)]
    flag[i] = sum / (2 * w + 1) > 1 / CORNER_R ? 1 : 0
  }
  // Fill gaps shorter than one dash period; drop corners shorter than a dash.
  const runs = (value: number, maxLen: number, to: number) => {
    let i = 0
    while (i < n) {
      if (flag[i] !== value) {
        i++
        continue
      }
      let j = i
      while (j < n && flag[j] === value) j++
      const len = track.ps[Math.min(n - 1, j)] - track.ps[i]
      if (len < maxLen && i > 0 && j < n) for (let k = i; k < j; k++) flag[k] = to
      i = j
    }
  }
  runs(0, DASH_PERIOD, 1)
  runs(1, DASH_ON, 0)
  return flag
}

/** The centre line on tarmac: dashes cut exactly along the Road (not to whole samples), solid in corners. */
function centreLine(track: Track, g: GeoBuilder, opts: TrackViewOptions, inJunction: Uint8Array): void {
  const n = track.n
  const segs = track.closed ? n : n - 1
  const corner = cornerFlags(track)
  const off = opts.dashOffset ?? 0
  const y = 0.035
  const hw = DASH_W / 2
  const i0 = Math.max(0, opts.from ?? 0)
  const i1 = Math.min(segs, opts.to ?? segs)
  const piece = (i: number, j: number, f0: number, f1: number) => {
    const p = (f: number, lat: number, out: number[]) => {
      const x0 = track.px[i] - track.tz[i] * lat
      const z0 = track.pz[i] + track.tx[i] * lat
      const x1 = track.px[j] - track.tz[j] * lat
      const z1 = track.pz[j] + track.tx[j] * lat
      out[0] = x0 + (x1 - x0) * f
      out[1] = track.pe[i] + (track.pe[j] - track.pe[i]) * f + y
      out[2] = z0 + (z1 - z0) * f
      return out
    }
    const a = p(f0, -hw, [0, 0, 0])
    const b = p(f0, hw, [0, 0, 0])
    const c = p(f1, -hw, [0, 0, 0])
    const d = p(f1, hw, [0, 0, 0])
    g.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], WHITE, WHITE, WHITE)
    g.tri(b[0], b[1], b[2], d[0], d[1], d[2], c[0], c[1], c[2], WHITE, WHITE, WHITE)
  }
  for (let i = i0; i < i1; i++) {
    const j = (i + 1) % n
    if (inJunction[i] || inJunction[j]) continue
    if (track.wt[i] <= 0.6) continue
    if (corner[i] && corner[j]) {
      piece(i, j, 0, 1)
      continue
    }
    const sa = track.ps[i] + off
    const len = j === 0 ? track.length - track.ps[i] : track.ps[j] - track.ps[i]
    if (len <= 1e-4) continue
    const sb = sa + len
    for (let ps = Math.floor(sa / DASH_PERIOD) * DASH_PERIOD; ps < sb; ps += DASH_PERIOD) {
      const lo = Math.max(sa, ps)
      const hi = Math.min(sb, ps + DASH_ON)
      if (hi > lo) piece(i, j, (lo - sa) / len, (hi - sa) / len)
    }
  }
}

/**
 * Ground: the drivable island (track.island either side) at road height that shows only shadows, so the
 * floor keeps its exact colour everywhere else. It is opaque to depth, so the road sits on it. On the
 * inside of tight bends the strip folds over itself: double-sided so nothing is culled, and the stencil
 * lets only the first layer draw each pixel, so overlaps never darken shadows twice (a depth test can't:
 * folded layers at the same height don't give identical depths, and the overlap showed as a lattice
 * along the triangle edges). The renderer and the post chain's target are created with a stencil buffer.
 * One mesh per stretch of Road: two meshes overlapping at the same height fight over depth and stripe
 * the shadows.
 */
export function buildGroundShadow(track: Track): Mesh {
  const pos: number[] = []
  const n = track.n
  const segs = track.closed ? n : n - 1
  const w = track.island
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n
    const ax = track.px[i] + track.tz[i] * w
    const az = track.pz[i] - track.tx[i] * w
    const bx = track.px[i] - track.tz[i] * w
    const bz = track.pz[i] + track.tx[i] * w
    const cx = track.px[j] + track.tz[j] * w
    const cz = track.pz[j] - track.tx[j] * w
    const dx = track.px[j] - track.tz[j] * w
    const dz = track.pz[j] + track.tx[j] * w
    const ei = track.pe[i] - 0.01
    const ej = track.pe[j] - 0.01
    pos.push(ax, ei, az, bx, ei, bz, cx, ej, cz, bx, ei, bz, dx, ej, dz, cx, ej, cz)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  geo.computeVertexNormals()
  const mat = new ShadowMaterial({
    color: '#2b2840',
    opacity: 0.35,
    side: DoubleSide,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: NotEqualStencilFunc,
    stencilZPass: ReplaceStencilOp,
  })
  if (track.ground) cutShapedGround(mat, track.ground)
  const mesh = new Mesh(geo, mat)
  mesh.receiveShadow = true
  mesh.renderOrder = -1
  return mesh
}

const ISLAND = new Color('#86b85a')
const SURFACE_COLORS = [C.tarmac, C.dirt, C.sand]

type P3 = [number, number, number]

/** Triangle wound so its face normal points along (nx, ny, nz). */
function face(g: GeoBuilder, a: P3, b: P3, c: P3, col: Color, nx: number, ny: number, nz: number, s = NO_SURF): void {
  const ux = b[0] - a[0]
  const uy = b[1] - a[1]
  const uz = b[2] - a[2]
  const vx = c[0] - a[0]
  const vy = c[1] - a[1]
  const vz = c[2] - a[2]
  const cx = uy * vz - uz * vy
  const cy = uz * vx - ux * vz
  const cz = ux * vy - uy * vx
  if (cx * nx + cy * ny + cz * nz >= 0) g.tri(...a, ...b, ...c, col, col, col, s, s, s)
  else g.tri(...a, ...c, ...b, col, col, col, s, s, s)
}

function quad(g: GeoBuilder, a: P3, b: P3, c: P3, d: P3, col: Color, nx: number, ny: number, nz: number, s = NO_SURF): void {
  face(g, a, b, c, col, nx, ny, nz, s)
  face(g, a, c, d, col, nx, ny, nz, s)
}

/**
 * A roundabout as in map.jpg: ring road round a raised grass island with a white kerb, edge lines, a dashed
 * line round the ring and four arms. Arms the stage doesn't use end in a cap.
 */
function buildJunction(j: Junction, half: number, road: GeoBuilder, lines: GeoBuilder): void {
  const e = j.e
  const col = SURFACE_COLORS[j.surfIdx]
  const surf = ONE_SURF[j.surfIdx]
  const yRoad = e + 0.025
  const yLine = e + 0.02
  const SEG = 72
  const armAng = j.ax.map((ax, k) => Math.atan2(j.az[k], ax))
  const opening = Math.asin(Math.min(1, (half + EDGE_W) / j.rOut)) + 0.01
  const inArm = (a: number) =>
    armAng.some((t) => {
      const d = Math.abs(((a - t + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
      return d < opening
    })
  const pt = (a: number, r: number, y: number): P3 => [j.x + Math.cos(a) * r, y, j.z + Math.sin(a) * r]
  /** Flat ring between radii, optionally leaving gaps where the arms join. */
  const annulus = (g: GeoBuilder, r0: number, r1: number, y: number, c: Color, gaps: boolean, s = NO_SURF) => {
    for (let k = 0; k < SEG; k++) {
      const a0 = (k / SEG) * Math.PI * 2
      const a1 = ((k + 1) / SEG) * Math.PI * 2
      if (gaps && inArm((a0 + a1) / 2)) continue
      quad(g, pt(a0, r0, y), pt(a0, r1, y), pt(a1, r1, y), pt(a1, r0, y), c, 0, 1, 0, s)
    }
  }
  /** Vertical cylinder wall facing out (or in). */
  const wall = (g: GeoBuilder, r: number, yTop: number, yBot: number, c: Color, gaps: boolean) => {
    for (let k = 0; k < SEG; k++) {
      const a0 = (k / SEG) * Math.PI * 2
      const a1 = ((k + 1) / SEG) * Math.PI * 2
      if (gaps && inArm((a0 + a1) / 2)) continue
      const am = (a0 + a1) / 2
      quad(g, pt(a0, r, yTop), pt(a1, r, yTop), pt(a1, r, yBot), pt(a0, r, yBot), c, Math.cos(am), 0, Math.sin(am))
    }
  }

  // Ring road and its outer edge line (open where the arms join).
  annulus(road, j.rIn - 0.01, j.rOut + 0.01, yRoad, col, false, surf)
  annulus(lines, j.rOut, j.rOut + EDGE_W, yLine, WHITE, true)
  // A solid line round the middle of the ring (it's all corner).
  annulus(lines, j.ring - DASH_W / 2, j.ring + DASH_W / 2, e + 0.035, WHITE, false)
  // Island: inner edge line, white kerb, raised grass top.
  const rIsl = j.rIn - EDGE_W
  annulus(lines, rIsl, j.rIn, yLine, WHITE, false)
  const yIsl = e + 0.35
  for (let k = 0; k < SEG; k++) {
    const a0 = (k / SEG) * Math.PI * 2
    const a1 = ((k + 1) / SEG) * Math.PI * 2
    face(road, [j.x, yIsl, j.z], pt(a0, rIsl, yIsl), pt(a1, rIsl, yIsl), ISLAND, 0, 1, 0, GRASS_SURF)
  }
  wall(lines, rIsl, yIsl, yLine, WHITE, false)

  // Arms: road out to the piece edge, with edge lines and a centre dash. Unused arms end in a white line.
  const used = [j.exit === 'S', true, j.exit === 'R', j.exit === 'L']
  const outer = half + EDGE_W
  const lineStart = Math.sqrt(Math.max(0, j.rOut * j.rOut - half * half))
  for (let k = 0; k < 4; k++) {
    const ax = j.ax[k]
    const az = j.az[k]
    const px = -az
    const pz = ax
    const P = (along: number, lat: number, y: number): P3 => [j.x + ax * along + px * lat, y, j.z + az * along + pz * lat]
    const a0 = j.rOut - 3
    const a1 = j.reach
    quad(road, P(a0, -half, yRoad), P(a0, half, yRoad), P(a1, half, yRoad), P(a1, -half, yRoad), col, 0, 1, 0, surf)
    for (const sd of [1, -1])
      quad(lines, P(lineStart, sd * half, yLine), P(lineStart, sd * outer, yLine), P(a1, sd * outer, yLine), P(a1, sd * half, yLine), WHITE, 0, 1, 0)
    for (let d = lineStart; d < a1; d += DASH_PERIOD) {
      const d1 = Math.min(a1, d + DASH_ON)
      quad(lines, P(d, -DASH_W / 2, e + 0.035), P(d, DASH_W / 2, e + 0.035), P(d1, DASH_W / 2, e + 0.035), P(d1, -DASH_W / 2, e + 0.035), WHITE, 0, 1, 0)
    }
    if (!used[k]) quad(lines, P(a1 - EDGE_W, -outer, yLine), P(a1 - EDGE_W, outer, yLine), P(a1, outer, yLine), P(a1, -outer, yLine), WHITE, 0, 1, 0)
  }
}

/**
 * A flat translucent band over the road between samples i0 and i1 (editor highlights: the selected piece,
 * pieces that overlap). Drawn on top of the road, never written to depth.
 */
export function buildRoadOverlay(track: Track, i0: number, i1: number, color: string, opacity: number, widen = 1): Mesh {
  const pos: number[] = []
  const half = (track.width / 2 + EDGE_W) * widen
  const a = Math.max(0, i0)
  const b = Math.min(track.n - 1, i1)
  for (let i = a; i < b; i++) {
    const j = i + 1
    const lx = (k: number) => track.px[k] - -track.tz[k] * half
    const lz = (k: number) => track.pz[k] - track.tx[k] * half
    const qx = (k: number) => track.px[k] + -track.tz[k] * half
    const qz = (k: number) => track.pz[k] + track.tx[k] * half
    const yi = track.pe[i] + 0.08
    const yj = track.pe[j] + 0.08
    pos.push(lx(i), yi, lz(i), qx(i), yi, qz(i), lx(j), yj, lz(j))
    pos.push(qx(i), yi, qz(i), qx(j), yj, qz(j), lx(j), yj, lz(j))
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  const m = new Mesh(g, new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false, side: DoubleSide }))
  m.renderOrder = 3
  return m
}

/** Free the geometry and materials of a group built here (or any other group that owns its own). */
export function disposeGroup(g: Object3D): void {
  g.traverse((o) => {
    const m = o as Mesh
    m.geometry?.dispose()
    const mat = m.material as Material | Material[] | undefined
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
    else mat?.dispose()
  })
}
