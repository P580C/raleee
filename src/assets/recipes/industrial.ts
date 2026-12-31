/**
 * Concrete and steel buildings after their reference sheets, cut down to the game's clean shapes: a station on
 * stilts, a pod with a roof garden, a block with a crane, a shop hung with ducts, a radio tower and a block with
 * outside stairs. Plain walls: no doors or windows. The front of a building faces +z.
 */
import type { Kit, Paint, V3 } from '../kit'
import { INDUSTRIAL as C } from '../palette'
import { recipe } from '../recipe'

const YES_NO = ['no', 'yes'] as const
type P2 = [number, number]

/** A box from corner to corner. */
function span(kit: Kit, [x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2, paint: Paint): void {
  kit.box([(x0 + x1) / 2, y0, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], paint)
}

/** The same, solid. */
function solidSpan(kit: Kit, [x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2): void {
  kit.solidBox((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y1, y0)
}

/** A flat patch lying on a roof. */
function patch(kit: Kit, [x0, x1]: P2, y: number, [z0, z1]: P2, colour: string): void {
  const c: V3[] = [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]]
  for (const i of [1, 2]) kit.tri(c[0], c[i], c[i + 1], [x0, y - 100, z0], colour, 0)
}

/** A flat-sided outline pushed out into a solid: [z, y] corners along x, or [x, y] corners along z. No hollows. */
function extrude(kit: Kit, along: 'x' | 'z', corners: P2[], from: number, to: number, paint: Paint): void {
  const at = (w: number) => corners.map(([u, y]): V3 => (along === 'x' ? [w, y, u] : [u, y, w]))
  const [a, b] = [at(from), at(to)]
  const inside: V3 = [0, 0, 0]
  for (const p of [...a, ...b]) for (let i = 0; i < 3; i++) inside[i] += p[i] / (corners.length * 2)
  for (let i = 0; i < corners.length; i++) {
    const j = (i + 1) % corners.length
    kit.tri(a[i], a[j], b[j], inside, paint, 0)
    kit.tri(a[i], b[j], b[i], inside, paint, 0)
  }
  for (const end of [a, b]) for (let i = 1; i + 1 < end.length; i++) kit.tri(end[0], end[i], end[i + 1], inside, paint, 0)
}

/** A box with its corners cut off, drawn in at each [height, inset] in turn. */
function hull(kit: Kit, [x0, x1]: P2, [z0, z1]: P2, cut: number, rings: P2[], colour: string): void {
  const at = ([y, i]: P2): V3[] => {
    const [a, b, c, d] = [x0 + i, x1 - i, z0 + i, z1 - i]
    return [[a + cut, y, c], [b - cut, y, c], [b, y, c + cut], [b, y, d - cut], [b - cut, y, d], [a + cut, y, d], [a, y, d - cut], [a, y, c + cut]]
  }
  for (let k = 0; k + 1 < rings.length; k++) kit.slab(at(rings[k]), at(rings[k + 1]), colour, 0)
}

/** A hand rail through these points, on posts. */
function rail(kit: Kit, points: V3[], colour: string, high = 1.1): void {
  points.forEach((p, i) => {
    const q = points[i + 1]
    const up = (v: V3): V3 => [v[0], v[1] + high, v[2]]
    kit.limb(p, up(p), 0.09, 0.09, colour)
    if (!q) return
    kit.limb(up(p), up(q), 0.09, 0.09, colour)
    const n = Math.round(Math.hypot(q[0] - p[0], q[2] - p[2]) / 4)
    for (let k = 1; k < n; k++) {
      const m: V3 = [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n, p[2] + ((q[2] - p[2]) * k) / n]
      kit.limb(m, up(m), 0.09, 0.09, colour)
    }
  })
}

/** A straight flight of steps from the middle of its top edge to the middle of its bottom one, running along x or z. */
function flight(kit: Kit, top: V3, foot: V3, width: number, tread: string, side: string): void {
  const alongX = Math.abs(foot[0] - top[0]) > Math.abs(foot[2] - top[2])
  const run = alongX ? foot[0] - top[0] : foot[2] - top[2]
  const n = Math.max(3, Math.round((top[1] - foot[1]) / 0.7))
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * run
    const y = top[1] - ((i + 0.6) / n) * (top[1] - foot[1])
    kit.box([top[0] + (alongX ? u : 0), y, top[2] + (alongX ? 0 : u)], alongX ? [Math.abs(run) / n, 0.15, width] : [width, 0.15, Math.abs(run) / n], tread)
  }
  const line: P2[] = [[alongX ? top[0] : top[2], top[1] + 0.2], [alongX ? foot[0] : foot[2], foot[1] + 0.2], [alongX ? foot[0] : foot[2], Math.max(0, foot[1] - 0.5)], [alongX ? top[0] : top[2], top[1] - 0.6]]
  const mid = alongX ? top[2] : top[0]
  for (const e of [-1, 1]) extrude(kit, alongX ? 'z' : 'x', line, mid + e * (width / 2) - 0.1, mid + e * (width / 2) + 0.1, side)
}

/** A round pipe through these points. */
function pipe(kit: Kit, points: V3[], r: number, colour: string): void {
  for (let i = 0; i + 1 < points.length; i++) kit.limb(points[i], points[i + 1], r, r, colour, 6)
}

/** A grey station held up on legs: a wide lower pod with a terrace on top, and a long one across its back corner. */
export const stiltStation = recipe({
  label: 'Station on stilts',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    lower: { label: 'Lower pod', min: 12, max: 19, step: 0.5, default: 15 },
    upper: { label: 'Upper pod', min: 13, max: 20, step: 0.5, default: 16 },
    mast: { label: 'Mast', min: 2, max: 9, step: 0.5, default: 5.5 },
  },
  build(kit, s) {
    const left = 3.6 - s.lower
    const right = s.upper - 4.8
    span(kit, [-7.4, 6.8], [0, 0.2], [-9.2, 7.8], C.concreteDark)
    // The solid part at the back, with a ledge round it, and the deck above.
    span(kit, [-2.4, 5.6], [0.2, 9.1], [-8.2, -0.6], C.concreteDark)
    span(kit, [-2.8, 6], [2, 2.6], [-8.6, -0.2], C.concrete)
    solidSpan(kit, [-2.4, 5.6], [0, 9.1], [-8.2, -0.6])
    span(kit, [-7.4, 7], [5.2, 5.9], [-9.4, 0.4], C.concrete)
    patch(kit, [-7.2, 6.8], 5.95, [-9.2, 0.2], C.floor)
    solidSpan(kit, [-7.4, 7], [5.2, 5.9], [-9.4, 0.4])
    rail(kit, [[-7.2, 5.9, -3.7], [-7.2, 5.9, -9.2], [6.8, 5.9, -9.2], [6.8, 5.9, 0.2]], C.steel)
    flight(kit, [5.2, 5.9, 0.4], [5.2, 0.2, 9], 2.8, C.steel, C.concrete)
    solidSpan(kit, [3.8, 6.6], [0, 3], [4.4, 9])

    for (const [x, w] of [[left + 5, 2], [-0.8, 3]]) {
      kit.box([x, 0.2, 3.2], [w + 0.8, 0.5, 4], C.concreteDark)
      kit.box([x, 0.2, 3.2], [w, 5, 3.2], C.concrete)
      kit.solidBox(x, 3.2, w, 3.2, 5)
    }
    const top = 10.1
    hull(kit, [left, 3.6], [-3.5, 9.3], 1.3, [[4.9, 1], [5.5, 0], [8.9, 0], [top, 1.1]], C.white)
    patch(kit, [left + 1.7, 3], top + 0.05, [-3, 7.6], C.floor)
    solidSpan(kit, [left, 3.6], [4.9, top], [-3.5, 9.3])
    rail(kit, [[left + 1.8, top, 0.4], [left + 1.8, top, 7.5], [1.8, top, 7.5], [1.8, top, 0.6]], C.steel)
    hull(kit, [-4.8, right], [-7.7, 0.4], 0.7, [[9.1, 0.6], [9.7, 0], [12.8, 0], [13.4, 0.6]], C.white)
    patch(kit, [-3.8, right - 1], 13.45, [-6.7, -0.6], C.concrete)
    solidSpan(kit, [-4.8, right], [9.1, 13.4], [-7.7, 0.4])

    // On the roof: a radar dome, a plant box and the mast.
    const x = kit.between(-0.4, 0.8)
    kit.loft([{ y: 13.4, r: 1, x, z: -3.6 }, { y: 13.8, r: 1.25, x, z: -3.6 }, { y: 14.5, r: 1.1, x, z: -3.6 }, { y: 15, r: 0.55, x, z: -3.6 }], 10, C.metal, { vary: 0.02 })
    extrude(kit, 'z', [[x + 2, 13.4], [x + 4, 13.4], [x + 3.3, 14.7], [x + 2, 14.7]], -5.6, -3.2, C.concrete)
    kit.limb([x + 0.5, 13.4, -5.8], [x + 0.5, 13.4 + s.mast, -5.8], 0.16, 0.06, C.dark, 4)
    for (const [dx, y] of [[0.4, 0.5], [-0.35, 0.62]]) kit.limb([x + 0.5 + dx, 13.4 + s.mast * y, -5.8], [x + 0.5 + dx, 13.4 + s.mast * (y + 0.25), -5.8], 0.12, 0.12, C.dark)
  },
})

/** A long rounded pod on one concrete leg, dark blue along its sides, with a terrace at the front and trees on top. */
export const podHouse = recipe({
  label: 'Pod with roof garden',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    length: { label: 'Length', min: 20, max: 30, step: 0.5, default: 24.5 },
    trees: { label: 'Trees', min: 0, max: 6, step: 1, default: 5 },
    terrace: { label: 'Terrace', options: YES_NO, default: 'yes' },
  },
  build(kit, s) {
    const h = s.length / 2
    const [y0, y1, z] = [6.6, 12.4, 4.2]
    // The leg: a wall flaring out at the foot, and an old tree trunk leaning beside it.
    span(kit, [-2.8, 6], [0, 0.2], [-2.8, 2.8], C.concreteDark)
    const flare: P2[] = [[-2.2, 0], [-0.6, 0.9], [0.4, 2.6], [0.8, 4.6]]
    for (let i = 0; i < 3; i++) extrude(kit, 'z', [flare[i], [2, flare[i][1]], [2, flare[i + 1][1]], flare[i + 1]], -1.9, 1.9, C.concrete)
    span(kit, [0.8, 4.9], [0, y0 + 0.3], [-1.9, 1.9], C.concrete)
    solidSpan(kit, [-1.4, 4.9], [0, y0], [-1.9, 1.9])
    kit.limb([-1.9, 0.4, 0.4], [-3.6, 3, 0.2], 0.7, 0.5, C.bark, 5)
    kit.limb([-3.6, 3, 0.2], [-7, y0 + 0.2, 0.6], 0.5, 0.35, C.bark, 5)
    kit.limb([-3.4, 2.8, 0.2], [-2.6, y0 + 0.2, -0.6], 0.4, 0.3, C.bark, 5)
    kit.solidPost(-2.2, 0.3, 0.8, 3)

    // The pod: a rounded section run along x, drawn in at both ends.
    const corner = 1.7
    const section = (x: number, k: number): V3[] => {
      const out: V3[] = []
      const [cy, a, b] = [(y0 + y1) / 2, (y1 - y0) / 2, z]
      for (const [sy, sz, from] of [[1, 1, 0], [1, -1, 1], [-1, -1, 2], [-1, 1, 3]])
        for (let i = 0; i <= 3; i++) {
          const t = (from + i / 3) * (Math.PI / 2)
          out.push([x, cy + (sy * (a - corner) + Math.sin(t) * corner) * k, (sz * (b - corner) + Math.cos(t) * corner) * k])
        }
      return out
    }
    const sides: Paint = (ny) => (Math.abs(ny) < 0.8 ? C.blue : C.white)
    const rings: [V3[], Paint][] = [[section(-h, 0.72), C.white], [section(-h + 0.6, 0.92), C.white], [section(-h + 1.7, 1), C.white], [section(-h * 0.45, 1), sides], [section(h - 1, 1), C.white], [section(h, 0.9), C.white]]
    for (let k = 0; k + 1 < rings.length; k++) {
      const [a, paint] = rings[k]
      const b = rings[k + 1][0]
      const heart: V3 = [(a[0][0] + b[0][0]) / 2, (y0 + y1) / 2, 0]
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length
        kit.tri(a[i], a[j], b[j], heart, paint, 0)
        kit.tri(a[i], b[j], b[i], heart, paint, 0)
      }
    }
    for (const [ring, x, colour] of [[rings[0][0], 0, C.white], [rings[5][0], 0, C.white], [section(h + 0.05, 0.76), 0, C.blueDark]] as const)
      for (let i = 1; i + 1 < ring.length; i++) kit.tri(ring[0], ring[i], ring[i + 1], [x, (y0 + y1) / 2, 0], colour, 0)
    solidSpan(kit, [-h, h], [y0, y1], [-z, z])

    // Boxes on the front and back, and the steps up on the right.
    extrude(kit, 'x', [[z - 0.1, 9.5], [5.5, 10], [5.5, 11.2], [z - 0.1, 11.6]], -5, 1.4, C.blue)
    span(kit, [-0.6, 4.6], [7.4, 9.6], [-5.5, -z + 0.1], C.blue)
    span(kit, [4.8, 6.4], [2.6, 2.9], [-1.6, 1.2], C.blue)
    flight(kit, [6.4, 2.9, 0], [10, 0.1, 0], 1.7, C.steel, C.blue)
    solidSpan(kit, [4.9, 9], [0, 2.4], [-0.9, 0.9])
    if (s.terrace === 'yes') {
      const [a, b] = [-8.7, 1.6]
      extrude(kit, 'x', [[2.4, 6.2], [2.4, 5.4], [4.6, 5.2], [9.8, 5.9], [9.8, 6.5], [2.4, 6.5]], a, b, C.blue)
      patch(kit, [a + 0.2, b - 0.2], 6.55, [z - 0.4, 9.6], C.wood)
      solidSpan(kit, [a, b], [5.2, 6.5], [z, 9.8])
      rail(kit, [[a + 0.15, 6.5, z], [a + 0.15, 6.5, 9.65], [b - 0.15, 6.5, 9.65], [b - 0.15, 6.5, z]], C.steel)
      for (const i of [0, 1, 2]) {
        const x = a + 1.8 + i * 3.3
        const at = 7.4 + kit.between(-0.5, 0.5)
        kit.limb([x, 6.5, at], [x, 8.8, at], 0.07, 0.07, C.steel)
        kit.loft([{ y: 8.4, r: 1.35, x, z: at }, { y: 9, r: 0, x, z: at }], 8, C.white, { vary: 0.04 })
      }
    }

    // The garden: a planted deck inside a low rim, a hut, and trees either side of it.
    span(kit, [-h + 2.3, h - 2.8], [y1 - 0.1, y1 + 0.45], [-3, 3], C.concrete)
    patch(kit, [-h + 2.6, h - 3.1], y1 + 0.5, [-2.7, 2.7], C.leafDark)
    patch(kit, [-h + 4.6, 5], y1 + 0.54, [-2.4, 2.4], C.wood)
    span(kit, [1.2, 5], [y1, y1 + 2.4], [-1.6, 0.8], C.concreteDark)
    kit.limb([-h + 3.4, y1, 2.3], [-h + 3.4, y1 + 5.2, 2.3], 0.07, 0.04, C.steel)
    const spots: P2[] = [[h - 5, -0.9], [-h + 3.7, -1.2], [h - 3.9, 1.5], [-3.4, -1.9], [h - 7.2, 1.9], [-h + 6, 1.8]]
    spots.slice(0, s.trees).forEach(([x, tz], i) => {
      const big = [1.35, 0.9, 1, 1, 1.05, 0.85][i] * kit.between(0.92, 1.08)
      const foot = y1 + 0.4
      kit.limb([x, foot, tz], [x, foot + 2.2 * big, tz], 0.2, 0.14, C.bark)
      kit.lump([x, foot + 3 * big, tz], [1.8 * big, 1.4 * big, 1.7 * big], i % 2 ? C.leafDark : C.leaf, { rough: 0.1, turn: kit.rand() * 6 })
    })
  },
})

/** A bare concrete block, taller at its left end, with a dark blue crane bolted to the front of it. */
export const craneBlock = recipe({
  label: 'Block with crane',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    hall: { label: 'Right part', min: 9, max: 18, step: 0.5, default: 13.5 },
    tower: { label: 'Tower height', min: 15, max: 22, step: 0.5, default: 17.5 },
    cables: { label: 'Cables', options: YES_NO, default: 'yes' },
  },
  build(kit, s) {
    const [x0, x1] = [-9.9, -3.9]
    const right = x1 + s.hall
    const back = -10
    const roof = 13.6
    span(kit, [x0 - 2, right + 2], [0, 0.15], [back - 0.8, 8], C.concreteDark)
    span(kit, [x0, x1], [0, s.tower], [back, 0], C.concrete)
    patch(kit, [x0 + 0.4, x1 - 0.4], s.tower + 0.05, [back + 0.4, -0.4], C.floor)
    solidSpan(kit, [x0, x1], [0, s.tower], [back, 0])
    // The hall: closed on the left, its right half open underneath.
    const open = Math.min(1.4, right - 5)
    const over = 6.4
    span(kit, [x1, open], [0, over], [back, -0.3], C.concrete)
    span(kit, [open, right], [0, over], [back, -5], C.concrete)
    span(kit, [x1, right], [over, roof], [back, -0.3], C.concrete)
    span(kit, [right - 1, right], [0, over], [-1.3, -0.3], C.concrete)
    patch(kit, [x1, right - 0.5], roof + 0.05, [back + 0.5, -0.8], C.floor)
    solidSpan(kit, [x1, open], [0, roof], [back, -0.3])
    solidSpan(kit, [open, right], [0, roof], [back, -5])
    solidSpan(kit, [right - 1, right], [0, roof], [-1.3, -0.3])
    solidSpan(kit, [open, right], [over, roof], [-5, -0.3])
    // Its frame shows on the back and the right side, and stands up past the roof.
    for (const x of [x1 + 0.5, (x1 + right) / 2, right - 0.4]) span(kit, [x - 0.5, x + 0.5], [0, roof + 0.6], [back - 0.35, back + 0.4], C.concrete)
    for (const y of [5.8, roof - 1.4]) {
      span(kit, [x1, right], [y, y + 0.8], [back - 0.2, back], C.concrete)
      span(kit, [right, right + 0.2], [y, y + 0.8], [back, -0.3], C.concrete)
    }
    span(kit, [right - 0.8, right + 0.25], [roof - 1.4, roof + 0.6], [-1.2, -0.2], C.concrete)

    // The crane: two upright plates, a wedge hung off the wall, a lattice on top and the cab at the end.
    const mid = -1.1
    const [a, b] = [mid - 2.35, mid + 2.35]
    for (const [p, q] of [[a - 0.4, mid - 0.15], [mid + 0.15, b + 0.4]]) span(kit, [p, q], [roof, s.tower + 2.2], [-2.4, -1.2], C.blue)
    for (const x of [mid - 0.9, mid + 0.9]) span(kit, [x - 0.25, x + 0.25], [roof + 1, roof + 1.7], [-7, -2.2], C.blueDark)
    span(kit, [mid - 1.2, mid + 1.2], [roof, roof + 1.9], [-7.6, -6.8], C.blueDark)
    extrude(kit, 'x', [[0.9, 7.6], [0.9, 15.8], [7.8, 15.8], [7.8, 13], [5.6, 9.6]], a, b, C.blue)
    span(kit, [a - 0.4, a], [9.6, 12], [1.6, 5], C.blueDark)
    for (const x of [a + 0.4, b - 0.4]) kit.limb([x, 9, -0.4], [x, 9, 1.2], 0.4, 0.4, C.dark, 4)
    solidSpan(kit, [a, b], [7.6, 15.8], [0, 7.8])
    const [t0, t1] = [-1, 8.4]
    const [low, high] = [15.8, 17.6]
    const bays = 4
    for (const x of [mid - 1.2, mid + 1.2]) {
      kit.limb([x, high, t0], [x, high, t1], 0.13, 0.13, C.white)
      for (let i = 0; i < bays; i++) {
        const [p, q] = [t0 + ((t1 - t0) * i) / bays, t0 + ((t1 - t0) * (i + 1)) / bays]
        kit.limb([x, i % 2 ? high : low, p], [x, i % 2 ? low : high, q], 0.1, 0.1, C.white)
      }
    }
    for (let i = 0; i <= bays; i++) kit.limb([mid - 1.2, high, t0 + ((t1 - t0) * i) / bays], [mid + 1.2, high, t0 + ((t1 - t0) * i) / bays], 0.1, 0.1, C.white)
    span(kit, [mid - 1, mid + 1], [14.2, 15.6], [7.8, 9.2], C.dark)
    span(kit, [mid - 2.1, mid + 2.1], [14, 16.9], [9, 12.3], C.blue)
    span(kit, [mid - 1.5, mid + 1.5], [13.4, 14], [9.4, 11.8], C.dark)
    solidSpan(kit, [mid - 2.1, mid + 2.1], [13.4, 16.9], [9, 12.3])
    kit.limb([mid, 10.6, 6], [mid, 4.4, 4], 0.45, 0.3, C.dark, 4)
    kit.limb([mid, 4.4, 4], [mid, 7.8, 1.4], 0.2, 0.2, C.dark)
    if (s.cables === 'yes') for (const [x, z, y] of [[-1.7, 11.9, 4], [1.4, 9.8, 6.5], [-0.4, 8, 7.5], [1.9, 7, 8]]) kit.limb([mid + x, 14, z], [mid + x + kit.between(-0.3, 0.3), y + kit.between(-0.6, 0.6), z], 0.07, 0.07, C.dark)
  },
})

/** A little corner shop: timber upstairs leaning out over the street, a tin side, a big sign box and ducts all over. */
export const ductShop = recipe({
  label: 'Shop with ducts',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 9, max: 15, step: 0.5, default: 10.5 },
    depth: { label: 'Depth', min: 9, max: 14, step: 0.5, default: 10.5 },
    sign: { label: 'Sign box', min: 2.5, max: 6, step: 0.25, default: 4.3 },
  },
  build(kit, s) {
    const right = s.width / 2
    const left = -right
    const [back, front] = [-s.depth / 2, s.depth / 2]
    const [floor, roof] = [4.2, 10.7]
    span(kit, [left - 0.5, right + 0.5], [0, 0.15], [back - 0.6, front + 0.9], C.concreteDark)
    span(kit, [left + 0.2, right - 0.4], [0, floor], [back + 0.2, front], C.steel)
    solidSpan(kit, [left, right], [0, roof], [back, front + 0.4])
    // Upstairs: timber, its front leaning back as it goes up, boards marked by darker strips.
    const tin = right - 2.4
    const lean: P2[] = [[back, floor], [front + 1.1, floor], [front + 1.1, floor + 0.5], [front - 0.8, roof], [back, roof]]
    extrude(kit, 'x', lean, left, tin, C.wood)
    span(kit, [left - 0.1, tin], [floor - 0.3, floor], [back - 0.1, front + 1.15], C.steel)
    const n = Math.floor((tin - left) / 1.3)
    for (let i = 1; i < n; i++) {
      const x = left + ((tin - left) * i) / n
      const [p, q]: V3[] = [[x, floor + 0.5, front + 1.15], [x, roof, front - 0.75]]
      kit.tri(p, [p[0] + 0.12, p[1], p[2]], [q[0] + 0.12, q[1], q[2]], [x, 6, 0], C.woodDark, 0)
      kit.tri(p, [q[0] + 0.12, q[1], q[2]], q, [x, 6, 0], C.woodDark, 0)
      patchUp(kit, x, floor, roof, back - 0.05, C.woodDark)
    }
    patch(kit, [left + 0.3, right - 0.6], roof + 0.05, [back + 0.3, front - 1.1], C.floor)
    // The taller timber strip, and the tin side wrapped round the corner.
    const tall = roof + 1.4
    extrude(kit, 'x', [[front - 1.6, 3.3], [front + 1.5, 3.3], [front + 1.5, floor + 0.5], [front - 0.6, tall], [front - 1.6, tall]], tin - 2.4, tin, C.woodDark)
    extrude(kit, 'x', [[back, floor - 0.3], [front, floor - 0.3], [front - 0.8, roof], [back, roof]], tin, right - 0.3, C.steel)
    extrude(kit, 'x', [[back + 2.6, 3.3], [front + 1.2, 3.3], [front + 1.6, 3.9], [front + 1.6, 5], [front - 0.4, 9.4], [back + 2.6, 9.4]], tin + 0.02, right + 0.4, C.metal)

    // The sign box on its posts.
    const w = 4.8
    const [bx, bz] = [right - w, front - 1.1 - w]
    for (const x of [bx + 0.2, bx + w - 0.2]) for (const z of [bz + 0.2, bz + w - 0.2]) kit.limb([x, roof, z], [x, tall + 0.2, z], 0.14, 0.14, C.dark)
    span(kit, [bx, bx + w], [tall + 0.1, tall + 0.1 + s.sign], [bz, bz + w], C.metal)
    patch(kit, [bx + 0.25, bx + w - 0.25], tall + 0.15 + s.sign, [bz + 0.25, bz + w - 0.25], C.metalDark)
    for (const k of [0.33, 0.66]) span(kit, [bx - 0.05, bx + w + 0.05], [tall + 0.1 + s.sign * k, tall + 0.22 + s.sign * k], [bz - 0.05, bz + w + 0.05], C.metalDark)

    // The awning, the board above it and four lanterns.
    const [a, b] = [left + 0.3, tin - 2.7]
    span(kit, [a, b], [floor + 0.6, floor + 1.4], [front + 0.6, front + 1.3], C.yellow)
    extrude(kit, 'x', [[front, floor - 0.2], [front + 2.4, floor - 1.1], [front + 2.4, floor - 0.8], [front, floor + 0.2]], a, b, C.blue)
    ;[0.12, 0.3, 0.7, 0.88].forEach((k, i) => {
      const x = a + (b - a) * k
      kit.loft([{ y: 2, r: 0.18, x, z: front + 2.1 }, { y: 2.35, r: 0.32, x, z: front + 2.1 }, { y: 2.8, r: 0.18, x, z: front + 2.1 }], 5, i < 2 ? C.yellow : C.red)
    })

    // Ducts down the tin side and across the back, a water tank on a shelf, and boxes on the roof.
    const z = kit.between(-0.5, 0.8)
    pipe(kit, [[right - 0.3, roof + 0.4, z], [right + 0.75, roof - 0.2, z], [right + 0.75, 2.9, z], [right + 0.6, 2.4, z - 0.7], [right + 0.6, 2.4, back + 1.4]], 0.38, C.steel)
    pipe(kit, [[left + 2.2, roof + 0.9, back + 1.4], [left + 2.2, roof + 0.7, back - 0.5], [left + 2.2, 3.4, back - 0.5], [left + 3.4, 2.7, back - 0.5]], 0.42, C.steel)
    pipe(kit, [[right - 2, 7.6, back - 0.4], [left + 4.2, 7.6, back - 0.4], [left + 4.2, 5.6, back - 0.4]], 0.36, C.metalDark)
    kit.box([right + 0.3, 6.2, back + 1.2], [2.2, 0.2, 2.2], C.steel)
    kit.loft([{ y: 6.4, r: 0.9, x: right + 0.4, z: back + 1.2 }, { y: 9.3, r: 0.9, x: right + 0.4, z: back + 1.2 }, { y: 9.6, r: 0.5, x: right + 0.4, z: back + 1.2 }], 10, C.metal, { vary: 0.02 })
    kit.box([left + 1.6, roof, kit.between(0.4, 1.8)], [1.5, 1.1, 0.8], C.white)
    kit.box([left + 1.7, roof, kit.between(-1.6, -0.6)], [0.8, 1.3, 1.5], C.metal)
    kit.loft([{ y: roof, r: 0.35, x: left + 4.4, z: back + 1.2 }, { y: roof + 2.4, r: 0.35, x: left + 4.4, z: back + 1.2 }], 6, C.dark)
    span(kit, [left - 0.9, left], [5, 9.6], [back + 0.4, back + 0.75], C.dark)
  },
})

/** A darker upright strip on a wall that faces the back. */
function patchUp(kit: Kit, x: number, y0: number, y1: number, z: number, colour: string): void {
  const c: V3[] = [[x, y0, z], [x + 0.12, y0, z], [x + 0.12, y1, z], [x, y1, z]]
  for (const i of [1, 2]) kit.tri(c[0], c[i], c[i + 1], [x, y0, z + 5], colour, 0)
}

/** A concrete tower in stacked bands on thin fins, its top floor jutting out over the front under a radio mast. */
export const commsTower = recipe({
  label: 'Radio tower',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 10, max: 15, step: 0.5, default: 11.8 },
    bands: { label: 'Bands', min: 1, max: 5, step: 1, default: 3 },
    mast: { label: 'Mast', options: YES_NO, default: 'yes' },
  },
  build(kit, s) {
    const h = s.width / 2
    span(kit, [-h - 2, h + 2], [0, 0.15], [-h - 2, h + 2], C.concreteDark)
    const foot = 3.1
    span(kit, [-h + 2.1, h - 2.1], [0, foot], [-h + 2.1, h - 2.1], C.steel)
    for (let i = 0; i < 6; i++) {
      const u = (i / 5 - 0.5) * (s.width - 4.4)
      span(kit, [u - 0.15, u + 0.15], [0, foot], [-h + 0.7, h - 0.7], C.concrete)
      span(kit, [-h + 0.7, h - 0.7], [0, foot - 0.02], [u - 0.15, u + 0.15], C.concrete)
    }
    const step = 4.1
    const top = foot + s.bands * step + 0.6
    span(kit, [-h + 0.5, h - 0.5], [foot, top - 0.8], [-h + 0.5, h - 0.5], C.dark)
    for (let i = 0; i < s.bands; i++) {
      const y = foot + i * step
      span(kit, [-h, h], [y, i === s.bands - 1 ? top : y + step - 0.55], [-h, h], C.concrete)
    }
    patch(kit, [-h + 0.35, h - 0.35], top + 0.05, [-h + 0.35, h - 0.35], C.floor)
    kit.solidBox(0, 0, s.width, s.width, top)

    // The top floor: a dark gap, then a slab whose front hangs down over the wall on a slope.
    const w = h * 0.73
    const out = h + 3.3
    const slab = top + 1.5
    const roof = slab + 2.1
    span(kit, [-w + 0.4, w - 0.4], [top, slab], [-h * 0.15, h], C.steel)
    span(kit, [-w, w], [slab, roof], [-h * 0.45, h], C.concrete)
    extrude(kit, 'x', [[h, roof], [out, roof], [out, roof - 3.6], [h, roof - 7.2]], -w, w, (ny) => (ny < -0.3 ? C.steel : C.concrete))
    patch(kit, [-w + 0.35, w - 0.35], roof + 0.05, [-h * 0.45 + 0.35, out - 0.35], C.floor)
    kit.solidBox(0, h + 1.6, w * 2, 3.3, roof, roof - 7.2)
    kit.solidBox(0, h * 0.27, w * 2, h * 1.45, roof, top)
    if (s.mast === 'no') return

    const [mx, mz] = [kit.between(-0.4, 0.4), h * 0.35 + kit.between(-0.4, 0.4)]
    const high = 5.2
    const leg = (k: number, i: number): V3 => {
      const r = 1.2 - 0.75 * k
      return [mx + (i === 0 || i === 3 ? -r : r), roof + k * high, mz + (i < 2 ? -r : r)]
    }
    for (let i = 0; i < 4; i++) {
      kit.limb(leg(0, i), leg(1, i), 0.14, 0.11, C.dark)
      for (const [k0, k1] of [[0, 0.36], [0.36, 0.68], [0.68, 0.95]]) kit.limb(leg(k0, i), leg(k1, (i + 1) % 4), 0.07, 0.07, C.dark)
      kit.limb(leg(0.68, i), leg(0.68, (i + 1) % 4), 0.07, 0.07, C.dark)
      const a = (i * Math.PI) / 2
      kit.box([mx + Math.cos(a) * 0.95, roof + high - 1, mz + Math.sin(a) * 0.95], [0.32, 1.5, 0.32], C.white)
    }
    // A dish on its left side.
    const dish: V3 = [mx - 1.15, roof + 1.9, mz]
    kit.limb([mx - 0.7, roof + 1.9, mz], dish, 0.3, 0.65, C.white, 8)
    const face = Array.from({ length: 8 }, (_, i): V3 => [dish[0], dish[1] + Math.sin((i * Math.PI) / 4) * 0.65, dish[2] + Math.cos((i * Math.PI) / 4) * 0.65])
    for (let i = 1; i < 7; i++) kit.tri(face[0], face[i], face[i + 1], [mx + 5, roof + 1.9, mz], C.metal, 0)
  },
})

/** A grey block on a brick foot, with a pale tin hood down its front, steel cages on the roof and stairs up outside. */
export const stairBlock = recipe({
  label: 'Block with stairs',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 11, max: 17, step: 0.5, default: 12.8 },
    height: { label: 'Height', min: 14, max: 21, step: 0.5, default: 17.3 },
    cages: { label: 'Roof cages', min: 0, max: 4, step: 1, default: 4 },
  },
  build(kit, s) {
    const h = s.width / 2
    const [back, front] = [-4.9, 4.9]
    const [low, top] = [5.9, s.height]
    span(kit, [-h - 4, h + 3.4], [0, 0.15], [back - 1.6, front + 3.2], C.concreteDark)
    span(kit, [-h, h * 0.2], [0, low], [back, front], C.brick)
    span(kit, [-h - 0.06, -h], [3, low - 0.1], [back + 0.3, 1.6], C.metal)
    solidSpan(kit, [-h, h * 0.2], [0, top], [back, front])
    // Upstairs reaches out past the brick, its corner cut away underneath.
    extrude(kit, 'z', [[-h, low], [h * 0.2, low], [h, low + 0.9], [h, top], [-h, top]], back, front, C.metalDark)
    solidSpan(kit, [h * 0.2, h], [low, top], [back, front])
    for (const y of [low + 3.6, low + 7.4]) span(kit, [-h - 0.05, h + 0.05], [y, y + 0.14], [back - 0.05, front + 0.05], C.steel)
    patch(kit, [-h + 0.35, h - 0.35], top + 0.05, [back + 0.35, front - 0.1], C.floor)

    // The hood: rounded over at the top, then a flat sheet below, held off the wall on a dark frame.
    const [a, b] = [-h + 0.5, h - 0.3]
    const lip = top - 4.4
    extrude(kit, 'x', [[front - 0.6, top + 0.7], [front + 1.1, top + 0.7], [front + 1.8, top - 0.2], [front + 2.5, lip + 1.2], [front + 2.5, lip], [front + 1.5, lip]], a, b, C.metal)
    extrude(kit, 'x', [[front + 1.5, lip], [front + 2.1, lip], [front + 2.1, lip - 3.4], [front + 1.6, lip - 3.4]], a + 0.2, b - 0.2, C.white)
    for (const x of [a + 0.6, b - 0.6]) {
      span(kit, [x - 0.15, x + 0.15], [lip - 3.2, top], [front + 0.9, front + 1.3], C.dark)
      for (let i = 0; i < 3; i++) kit.limb([x, lip - 3 + i * 2.3, front], [x, lip - 1 + i * 2.3, front + 1.1], 0.1, 0.1, C.dark)
    }
    solidSpan(kit, [a, b], [lip - 3.4, top], [front, front + 2.4])

    // The stairs: a landing round the left corner, then down to the right behind a solid wall.
    const wall = front + 2
    const left = -h - 1.9
    const land = 5.4
    const bend = -h * 0.16
    const foot = h + 2.1
    const third = (foot - bend) * 0.38
    span(kit, [left, bend], [land - 0.3, land], [front - 2.5, wall], C.tan)
    span(kit, [left, bend], [land - 0.3, land + 2], [wall, wall + 0.3], C.tan)
    span(kit, [left, left + 0.3], [land - 0.3, land + 2], [front - 2.5, wall], C.tan)
    span(kit, [left, -h], [land - 0.3, land + 2], [front - 2.5, front - 2.2], C.tan)
    span(kit, [-h, -h + 0.9], [0, land - 0.3], [front, wall + 0.2], C.tan)
    const slope: P2[][] = [
      [[bend - 1.9, land - 0.3], [bend, land + 2], [bend + third, 4.5], [bend + third, 0]],
      [[bend + third, 0], [bend + third, 4.5], [bend + third + 1.5, 4.5], [bend + third + 1.5, 0]],
      [[bend + third + 1.5, 0], [bend + third + 1.5, 4.5], [foot, 1.2], [foot, 0]],
    ]
    for (const part of slope) extrude(kit, 'z', part, wall, wall + 0.3, C.tan)
    flight(kit, [bend, land, (front + wall) / 2], [foot, 0.1, (front + wall) / 2], 1.7, C.concrete, C.concreteDark)
    solidSpan(kit, [bend, foot], [0, 4], [front, wall + 0.3])
    solidSpan(kit, [left, bend], [land - 0.3, land + 2], [front - 2.5, wall + 0.3])
    solidSpan(kit, [-h, -h + 0.9], [0, land], [front, wall + 0.2])

    // On the roof: steel cages round the machinery, and a slatted screen.
    const size = 2.8
    const spots: P2[] = [[-h + 3, -2.6], [-h + 6.2, -2.6], [h - 2.8, 1], [-h + 3, 1.2]]
    spots.slice(0, s.cages).forEach(([x, z]) => {
      const corner = (i: number, y: number): V3 => [x + (i === 0 || i === 3 ? -size : size) / 2, y, z + (i < 2 ? -size : size) / 2]
      for (let i = 0; i < 4; i++) {
        kit.limb(corner(i, top), corner(i, top + size), 0.12, 0.12, C.dark)
        kit.limb(corner(i, top + size), corner((i + 1) % 4, top + size), 0.12, 0.12, C.dark)
      }
      kit.limb(corner(3, top), corner(2, top + size), 0.08, 0.08, C.dark)
      kit.box([x + kit.between(-0.3, 0.3), top, z + kit.between(-0.3, 0.3)], [1.6, 1.5, 1.6], C.metal)
    })
    span(kit, [h - 4.4, h - 1.2], [top, top + 2.9], [-4.3, -4.1], C.metal)
    // Ducts down the back and pipes round the left side.
    const duct = kit.between(-1.5, 0.5)
    for (const x of [duct, duct + 1.1]) span(kit, [x, x + 0.8], [low + 4 - (x - duct), top + 0.6], [back - 0.7, back], C.steel)
    span(kit, [duct, duct + 1.9], [low + 2.6, low + 3.8], [back - 0.7, back], C.steel)
    pipe(kit, [[-h - 0.15, low + 0.3, 3], [-h - 0.15, low + 3.2, 3], [-h - 0.15, low + 3.2, front]], 0.14, C.tan)
  },
})
