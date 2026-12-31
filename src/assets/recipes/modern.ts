/**
 * Modern buildings after the paper model reference sheet: bold blocks in strong flat colours. Plain walls like the
 * village's: no doors or windows. The front of a building faces +z.
 */
import type { Kit, V3 } from '../kit'
import { MODERN as C } from '../palette'
import { recipe } from '../recipe'
import { oblong, panel, type Face } from '../walls'


/** An oblong plan whose front corners can be rounded. */
interface Plan {
  x0: number
  x1: number
  z0: number
  z1: number
  /** Radii of the front left and front right corners. */
  left?: number
  right?: number
}

/** The corners of a plan, `grow` metres further out (or in, below 0). */
function outline(p: Plan, y: number, grow = 0): V3[] {
  const [x0, x1, z0, z1] = [p.x0 - grow, p.x1 + grow, p.z0 - grow, p.z1 + grow]
  const out: V3[] = [[x0, y, z0], [x1, y, z0]]
  const steps = 5
  const bend = (r: number, cx: number, from: number) => {
    for (let i = 0; i <= steps; i++) {
      const a = from + ((i / steps) * Math.PI) / 2
      out.push([cx + Math.cos(a) * r, y, z1 - r + Math.sin(a) * r])
    }
  }
  if (p.right) bend(p.right + grow, x1 - p.right - grow, 0)
  else out.push([x1, y, z1])
  if (p.left) bend(p.left + grow, x0 + p.left + grow, Math.PI / 2)
  else out.push([x0, y, z1])
  return out
}

/** Walls on a plan between two heights, under a flat roof of another colour with a `rim` of the walls showing round it. */
function storeys(kit: Kit, p: Plan, y0: number, y1: number, wall: string, roof = wall, rim = 0.3): void {
  kit.slab(outline(p, y0), outline(p, y1), wall, 0)
  if (roof === wall) return
  const top = outline(p, y1 + 0.05, -rim)
  for (let i = 1; i + 1 < top.length; i++) kit.tri(top[0], top[i], top[i + 1], [0, -100, 0], roof, 0)
}

/** A flat oblong patch of roof. */
function patch(kit: Kit, x: number, y: number, z: number, w: number, d: number, colour: string): void {
  const c = outline({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 }, y)
  for (const i of [1, 2]) kit.tri(c[0], c[i], c[i + 1], [x, y - 100, z], colour, 0)
}

/** A tall block cut by deep slots front and back, held on a narrow neck above its base, with a stair shaft on one side. */
export const slotBlock = recipe({
  label: 'Slotted block',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 11, max: 18, step: 0.5, default: 14 },
    depth: { label: 'Depth', min: 10, max: 16, step: 0.5, default: 13 },
    tall: { label: 'Block height', min: 7, max: 15, step: 0.5, default: 10.5 },
  },
  build(kit, s) {
    const { width: w, depth: d } = s
    const base = 4.2
    const foot = 6
    const top = foot + s.tall
    const cut = d * 0.3
    const slot = w * 0.1
    const finger = (w - slot * 2) / 3
    const rim = 0.25
    kit.box([0, 0, 0], [w, base, d], C.teal)
    patch(kit, 0, base + 0.05, 0, w, d, C.coral)
    kit.box([0, base, 0], [w * 0.78, foot - base, d * 0.78], C.coral)
    // The core, darker where the slots show it, then the three fingers each side of it.
    const deep = d - cut * 2
    kit.box([0, foot, 0], [w - 0.02, s.tall - 0.02, deep], C.greenDark)
    const roof = (x: number, z: number, rw: number, rd: number) => patch(kit, x, top + 0.06, z, rw, rd, C.coral)
    for (const e of [-1, 1]) kit.box([e * (w / 2 - finger / 2), foot, 0], [finger, s.tall, deep], C.green)
    patch(kit, 0, top + 0.03, 0, w, deep, C.pale)
    roof(0, 0, w - rim * 2, deep - rim * 2)
    for (const i of [-1, 0, 1]) {
      const x = i * (finger + slot)
      for (const e of [-1, 1]) {
        const z = e * (d / 2 - cut / 2)
        kit.box([x, foot, z], [finger, s.tall, cut], C.green)
        patch(kit, x, top + 0.03, z, finger, cut, C.pale)
        // Its roof runs on into the middle's.
        roof(x, e * (d / 2 - rim - (cut + rim) / 2), finger - rim * 2, cut + rim)
        const f: Face = { x, z: e * (d / 2), side: e > 0 ? 0 : 2 }
        panel(kit, f, oblong(0, foot, finger * 0.62, s.tall * 0.72), 0.05, C.greenDark)
      }
    }
    // The shaft stands against the left side, its top sloping away from the block.
    const sw = 3.4
    const out = 2.5
    const z = d * kit.between(-0.08, 0.08)
    const x0 = -w / 2 - out
    const x1 = -w / 2 + 0.05
    const high = foot + s.tall * 0.66
    const at = (y0: number, y1: number): V3[] => [[x0, y0, z - sw / 2], [x1, y1, z - sw / 2], [x1, y1, z + sw / 2], [x0, y0, z + sw / 2]]
    kit.block(at(0, 0), at(high - 1.4, high), (ny) => (ny > 0.5 ? C.tealLight : C.teal))
    kit.solidBox(0, 0, w, d, top)
    kit.solidBox(-w / 2 - out / 2, z, out, sw, high)
  },
})

/** Flats with one great rounded corner, standing on a neck above a curved ledge and a low wing to the left. */
export const roundFlats = recipe({
  label: 'Curved flats',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 10, max: 18, step: 0.5, default: 13 },
    floors: { label: 'Floors', min: 2, max: 6, step: 1, default: 3 },
    wing: { label: 'Wing', min: 5, max: 14, step: 0.5, default: 9 },
  },
  build(kit, s) {
    const w = s.width
    const low = 5.2
    const ledge = low + 0.9
    const from = ledge + 1.5
    const top = from + s.floors * 3.6
    const body: Plan = { x0: -w / 2, x1: w / 2, z0: -w / 2, z1: w / 2, right: w * 0.45 }
    // The wing comes further forward than the flats.
    const front = w / 2 + 3
    const wing: Plan = { x0: -w / 2 - s.wing, x1: -w / 2 + 1.5, z0: -w / 2 + 1.2, z1: front }
    storeys(kit, wing, 0, low, C.yellow, C.coral)
    storeys(kit, body, 0, ledge, C.yellow)
    for (const y of [1.2, 3.8]) kit.slab(outline(body, y, 0.06), outline(body, y + 0.18, 0.06), C.yellowDark, 0)
    storeys(kit, { ...body, x0: -w / 2 + 0.6, z0: -w / 2 + 0.6, x1: w / 2 - 0.6, z1: w / 2 - 0.6 }, ledge, from, C.yellowDark)
    storeys(kit, { x0: -w / 2 - 1.2, x1: w / 2 - 1.5, z0: -w / 2 + 3, z1: front + 1.2, right: w * 0.6 }, ledge, ledge + 1.2, C.yellow, C.coral)
    storeys(kit, body, from, top, C.yellow, C.coral, 0.4)
    kit.slab(outline(body, from + 1, 0.06), outline(body, from + 1.18, 0.06), C.yellowDark, 0)
    // A low rail in an L on the roof.
    const [rx, rz] = [w * kit.between(0, 0.12), w * kit.between(0, 0.12)]
    kit.box([rx, top, rz], [w * 0.3, 0.5, 0.3], C.pale)
    kit.box([rx + w * 0.15, top, rz - w * 0.14], [0.3, 0.5, w * 0.3], C.pale)
    kit.solidAround(outline(body, top))
    kit.solidBox((wing.x0 + wing.x1) / 2, (wing.z0 + wing.z1) / 2, wing.x1 - wing.x0, wing.z1 - wing.z0, low)
  },
})

/** A small works: a low hall with a barrel roof light and a chimney, and a tall shed with a sloping roof at the right. */
export const works = recipe({
  label: 'Works',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    hall: { label: 'Hall length', min: 11, max: 22, step: 0.5, default: 14.5 },
    depth: { label: 'Depth', min: 10, max: 18, step: 0.5, default: 13 },
    shed: { label: 'Shed height', min: 9, max: 15, step: 0.5, default: 12.5 },
    chimney: { label: 'Chimney height', min: 12, max: 24, step: 0.5, default: 17 },
  },
  build(kit, s) {
    const { hall: w, depth: d } = s
    const low = 5.2
    storeys(kit, { x0: -w, x1: 0, z0: -d / 2, z1: d / 2 }, 0, low, C.blue, C.coral, 0.02)
    kit.solidBox(-w / 2, 0, w, d, low)
    // The shed: a flat strip of roof, then a long slope down to the right.
    const sw = 8
    const eaves = s.shed * 0.58
    const flat = sw * 0.3
    const [z0, z1] = [-d / 2 - 0.5, d / 2]
    const side = (z: number): V3[] => [[0, 0, z], [sw, 0, z], [sw, eaves, z], [flat, s.shed, z], [0, s.shed, z]]
    const [back, front] = [side(z0), side(z1)]
    const inside: V3 = [sw * 0.4, eaves * 0.6, 0]
    for (const end of [back, front]) for (let i = 1; i < 4; i++) kit.tri(end[0], end[i], end[i + 1], inside, C.blue, 0)
    for (let i = 1; i < 5; i++) {
      const j = (i + 1) % 5
      kit.tri(back[i], back[j], front[j], inside, i === 3 ? C.coral : C.blue, 0)
      kit.tri(back[i], front[j], front[i], inside, i === 3 ? C.coral : C.blue, 0)
    }
    kit.solidBox(sw / 2, (z0 + z1) / 2, sw, z1 - z0, s.shed)
    // The way in, between the two.
    storeys(kit, { x0: -3.6, x1: 0.02, z0: d / 2 - 5.5, z1: d / 2 + 1.1 }, 0, low + 0.9, C.blue, C.coral, 0.02)
    kit.solidBox(-1.8, d / 2, 3.6, 2.2, low + 0.9)

    const cz = -d / 2 + 2.6 + kit.between(0, d * 0.1)
    for (const [r, y0, y1] of [[2, low, s.chimney - 1.5], [1.35, s.chimney - 1.6, s.chimney]]) kit.loft([{ y: y0, r, x: -2.9, z: cz }, { y: y1, r, x: -2.9, z: cz }], 12, C.orange, { vary: 0 })

    // Half a barrel lying front to back, its ends filled in and edged.
    const r = 2.7
    const bx = -w + r + 0.9
    const half = d * 0.36
    const arc = (radius: number, z: number): V3[] => Array.from({ length: 9 }, (_, i) => [bx + Math.cos((i / 8) * Math.PI) * radius, low + Math.sin((i / 8) * Math.PI) * radius, z])
    const [a, b] = [arc(r, -half), arc(r, half)]
    const heart: V3 = [bx, low, 0]
    for (let i = 0; i < 8; i++) {
      kit.tri(a[i], a[i + 1], b[i + 1], heart, C.orange, 0)
      kit.tri(a[i], b[i + 1], b[i], heart, C.orange, 0)
    }
    for (const e of [-1, 1]) {
      for (const [radius, out, colour] of [[r, 0, C.pale], [r - 0.35, 0.04, C.tan]] as const) {
        const end = arc(radius, e * (half + out))
        for (let i = 0; i < 8; i++) kit.tri([bx, low, e * (half + out)], end[i], end[i + 1], heart, colour, 0)
      }
    }
  },
})

/** A tower with rounded front corners stepping up from two wide tiers, with a square lantern on its roof. */
export const roundTower = recipe({
  label: 'Curved tower',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 14, max: 22, step: 0.5, default: 18 },
    floors: { label: 'Tower floors', min: 2, max: 6, step: 1, default: 3 },
  },
  build(kit, s) {
    const h = s.width / 2
    const tier = (x0: number, x1: number, z0: number, z1: number, r: number): Plan => ({ x0: x0 * h, x1: x1 * h, z0: z0 * h, z1: z1 * h, left: r * h, right: r * h })
    const first = tier(-1, 1, -1, 1, 0.42)
    const second = tier(-0.69, 0.8, -0.43, 0.77, 0.36)
    const tower = tier(-0.79, 0.21, -0.86, 0.4, 0.36)
    const [y1, y2] = [7.3, 10]
    const top = y2 + 0.6 + s.floors * 3
    storeys(kit, first, 0, y1, C.apricot, C.cream)
    kit.slab(outline(first, 0, 0.15), outline(first, 1.7, 0.15), C.apricot, 0)
    storeys(kit, second, y1, y2, C.apricot, C.cream, 0.02)
    kit.slab(outline(second, y2 - 1, 0.06), outline(second, y2 - 0.82, 0.06), C.apricotDark, 0)
    storeys(kit, tower, y1, top, C.apricot, C.cream, 0.02)
    const lx = -0.29 * h
    const lz = h * kit.between(-0.4, -0.25)
    const l = h * 0.6
    kit.box([lx, top, lz], [l, 1.3, l], C.tealLight)
    patch(kit, lx, top + 1.35, lz, l - 0.6, l - 0.6, C.cream)
    kit.solidAround(outline(first, y1, 0.15))
    kit.solidAround(outline(tower, top))
  },
})

/** Half the folded roof, from the middle out: how far across (1 = its edge) and how high (1 = a peak). */
const FOLDS = [[0.08, 0], [0.28, 1], [0.45, 1], [0.65, 0], [0.79, 0], [1, 1]]

/** A square pavilion on two floors under a folded roof like a paper fan. */
export const foldedRoof = recipe({
  label: 'Folded roof pavilion',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 11, max: 20, step: 0.5, default: 14 },
    depth: { label: 'Depth', min: 11, max: 20, step: 0.5, default: 14 },
    fold: { label: 'Fold height', min: 2, max: 5, step: 0.25, default: 3.25 },
  },
  build(kit, s) {
    const { width: w, depth: d } = s
    const low = 3.9
    const deck = low + 1.6
    const top = deck + 4.6
    kit.box([0, 0, 0], [w, low, d], C.olive)
    kit.box([0, low, 0], [w + 2.4, deck - low, d + 2.4], C.salmon)
    patch(kit, 0, deck + 0.05, 0, w + 2, d + 2, C.olive)
    const [uw, ud] = [w * 0.87, d * 0.87]
    kit.box([0, deck, 0], [uw, top - deck, ud], C.mint)

    // The roof: one folded sheet, white along its cut edges.
    const across = w * 0.645
    const half = d / 2
    const thick = 0.5
    const line = [...FOLDS.map(([x, y]) => [-x, y]).reverse(), ...FOLDS].map(([x, y]) => [x * across, top + y * s.fold])
    const sheet = (ny: number) => (Math.abs(ny) < 0.05 ? C.pale : C.mint)
    for (let i = 0; i + 1 < line.length; i++) {
      const [[x0, y0], [x1, y1]] = [line[i], line[i + 1]]
      const at = (up: number): V3[] => [[x0, y0 + up, -half], [x1, y1 + up, -half], [x1, y1 + up, half], [x0, y0 + up, half]]
      kit.block(at(0), at(thick), sheet)
    }
    // Braces across the three valleys.
    const z = d * kit.between(0.24, 0.32)
    for (const [x, flat] of [[-0.72, 0.07], [0, 0.08], [0.72, 0.07]]) {
      const [foot, wide] = [flat * across, (flat + 0.12) * across]
      const y = top + thick
      for (const e of [-1, 1]) {
        const at = (dz: number): V3[] => [[x * across - foot, y, e * z + dz], [x * across + foot, y, e * z + dz], [x * across + wide, y + s.fold * 0.6, e * z + dz], [x * across - wide, y + s.fold * 0.6, e * z + dz]]
        kit.block(at(-0.15), at(0.15), C.salmon)
      }
    }
    kit.solidBox(0, 0, w, d, low)
    kit.solidBox(0, 0, w + 2.4, d + 2.4, deck, low)
    kit.solidBox(0, 0, uw, ud, top)
  },
})
