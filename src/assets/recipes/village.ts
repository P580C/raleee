/**
 * Village buildings, walls and fences, after the village reference sheets: cottages with porches and dormers, plain
 * red-roofed houses, churches and halls. The front of a building faces +z.
 */
import type { Kit, V3 } from '../kit'
import { ROOF, VILLAGE, VILLAGE_PART as PART } from '../palette'
import { recipe } from '../recipe'

const YES_NO = ['no', 'yes'] as const
/** Doors, windows and storeys suit the cars, which are drawn at twice life size (m). */
const DOOR_W = 1.8
const DOOR_H = 3.2
const WIN = 1.5

/** One upright face of a building: its middle on the ground, and which way it looks (0 +z, 1 +x, 2 -z, 3 -x). */
interface Face {
  x: number
  z: number
  side: number
}

/** A point on a face: `u` along it, `y` up, `out` from the wall. */
function on(f: Face, u: number, y: number, out: number): V3 {
  if (f.side % 2) return [f.x + (f.side === 1 ? out : -out), y, f.z + u]
  return [f.x + u, y, f.z + (f.side === 0 ? out : -out)]
}

/** A flat many-sided panel just off a wall: [u, y] corners in order. */
function panel(kit: Kit, f: Face, corners: [number, number][], out: number, colour: string): void {
  const p = corners.map(([u, y]) => on(f, u, y, out))
  const behind = on(f, corners[0][0], corners[0][1], out - 5)
  for (let i = 1; i + 1 < p.length; i++) kit.tri(p[0], p[i], p[i + 1], behind, colour, 0)
}

/** A box standing `out` from a wall, reaching a little into it. */
function proud(kit: Kit, f: Face, u: number, y: number, w: number, h: number, out: number, colour: string): void {
  const m = on(f, u, y, out / 2 - 0.05)
  const d = out + 0.1
  kit.box(m, f.side % 2 ? [d, h, w] : [w, h, d], colour)
}

const oblong = (u: number, y: number, w: number, h: number): [number, number][] => [[u - w / 2, y], [u + w / 2, y], [u + w / 2, y + h], [u - w / 2, y + h]]
const arch = (u: number, y: number, w: number, h: number): [number, number][] => [
  [u - w / 2, y], [u + w / 2, y], [u + w / 2, y + h - w * 0.7], [u + w * 0.3, y + h - w * 0.25], [u, y + h], [u - w * 0.3, y + h - w * 0.25], [u - w / 2, y + h - w * 0.7],
]

/** A framed window of four panes. */
function pane(kit: Kit, f: Face, u: number, y: number, frame: string, w = WIN, h = WIN * 1.25): void {
  proud(kit, f, u, y, w + 0.4, h + 0.4, 0.12, frame)
  const bar = 0.14
  const pw = (w - bar) / 2
  const ph = (h - bar) / 2
  for (const i of [-1, 1]) for (const k of [0, 1]) panel(kit, f, oblong(u + (i * (pw + bar)) / 2, y + 0.2 + k * (ph + bar), pw, ph), 0.14, PART.glass)
}

/** A pointed church window. */
function lancet(kit: Kit, f: Face, u: number, y: number, w: number, h: number, frame: string): void {
  panel(kit, f, arch(u, y - 0.2, w + 0.45, h + 0.5), 0.05, frame)
  panel(kit, f, arch(u, y, w, h), 0.09, PART.glass)
}

/** A framed door with `steps` in front of it. */
function door(kit: Kit, f: Face, u: number, frame: string, colour: string, steps = 1, glazed = false): void {
  const y = steps * 0.25
  proud(kit, f, u, 0, DOOR_W + 0.5, y + DOOR_H + 0.3, 0.12, frame)
  panel(kit, f, oblong(u, y, DOOR_W, DOOR_H), 0.14, colour)
  if (glazed) for (const i of [-1, 1]) panel(kit, f, oblong(u + i * 0.36, y + DOOR_H * 0.55, 0.56, DOOR_H * 0.36), 0.16, PART.glass)
  for (let i = 0; i < steps; i++) proud(kit, f, u, 0, DOOR_W + 0.4 + (steps - i) * 0.4, (i + 1) * 0.25, 0.4 + (steps - i) * 0.45, PART.stone)
}

interface Gabled {
  /** Middle of the walls. */
  x: number
  z: number
  /** Which way the ridge runs. */
  along: 'x' | 'z'
  /** Length along the ridge, width across it, height of the walls and of the roof above them. */
  length: number
  width: number
  eaves: number
  rise: number
  /** Height the walls start at (a dormer's). */
  from?: number
  wall: string
  roof: string
  /** Raised boards along the gable ends. */
  boards?: string
  /** Snow lying on the roof: a cover down to near the eaves, or just along the ridge. */
  snow?: 'ridge' | 'deep' | 'none'
  over?: number
}

/** Walls under a pitched roof. */
function gabled(kit: Kit, g: Gabled): void {
  const at = (u: number, y: number, v: number): V3 => (g.along === 'x' ? [g.x + u, y, g.z + v] : [g.x + v, y, g.z + u])
  const L = g.length / 2
  const W = g.width / 2
  const y0 = g.from ?? 0
  const ridge = g.eaves + g.rise
  const slope = g.rise / W
  const over = g.over ?? 0.6
  const quad = (u0: number, u1: number, y: number) => [at(u0, y, -W), at(u1, y, -W), at(u1, y, W), at(u0, y, W)]
  kit.block(quad(-L, L, y0), quad(-L, L, g.eaves), g.wall)
  for (const e of [-L, L]) kit.tri(at(e, g.eaves, -W), at(e, g.eaves, W), at(e, ridge, 0), at(0, g.eaves, 0), g.wall, 0)
  /** One side of the roof from `v0` to `v1` across, `lift` above the rafters. */
  const sheet = (side: number, u0: number, u1: number, v0: number, v1: number, lift: number, thick: number, colour: string) => {
    const h = (v: number) => ridge - v * slope + lift
    const lo = [at(u0, h(v0), side * v0), at(u0, h(v1), side * v1), at(u1, h(v1), side * v1), at(u1, h(v0), side * v0)]
    kit.block(lo, lo.map(([x, y, z]): V3 => [x, y + thick, z]), colour)
  }
  const eave = W + over
  const board = g.boards ? 0.35 : 0
  for (const side of [-1, 1]) {
    sheet(side, -L - over, L + over, 0, eave, 0, 0.35, g.roof)
    if (g.boards) for (const e of [-1, 1]) sheet(side, e * (L + over) - (e > 0 ? board : 0), e * (L + over) + (e > 0 ? 0 : board), 0, eave + 0.1, 0, 0.6, g.boards)
    if (g.snow === 'deep') sheet(side, -L - over + board + 0.1, L + over - board - 0.1, 0, eave - 0.15, 0.35, 0.3, ROOF.snow)
    if (g.snow === 'ridge') sheet(side, -L - over + board, L + over - board, 0, 0.7, 0.35, 0.2, ROOF.snow)
  }
}

/** A box whose top slopes down from `back` to `front` height along +z (lean-to roofs and walls). */
function leanTo(kit: Kit, x: number, z: number, w: number, d: number, back: number, front: number, colour: string, bottom?: number): void {
  const a = w / 2
  const hi: V3[] = [[x - a, back, z], [x + a, back, z], [x + a, front, z + d], [x - a, front, z + d]]
  kit.block(hi.map(([px, y, pz]): V3 => [px, bottom === undefined ? 0 : y - bottom, pz]), hi, colour)
}

function chimney(kit: Kit, x: number, z: number, from: number, top: number, colour: string, cap: string): void {
  kit.box([x, from, z], [1.2, top - from, 1.2], colour)
  kit.box([x, top, z], [1.6, 0.35, 1.6], cap)
  kit.box([x, top + 0.35, z], [0.8, 0.03, 0.8], PART.dark)
}

/** A village cottage, its long side to the front, with one of four ways in. */
export const cottage = recipe({
  label: 'Cottage',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 8, max: 14, step: 0.5, default: 10 },
    depth: { label: 'Depth', min: 6, max: 10, step: 0.5, default: 8 },
    eaves: { label: 'Wall height', min: 5, max: 8, step: 0.25, default: 6 },
    pitch: { label: 'Roof height', min: 3, max: 6, step: 0.25, default: 5 },
    entrance: { label: 'Way in', options: ['veranda', 'side porch', 'gabled porch', 'canopy'], default: 'canopy' },
    dormer: { label: 'Dormer', options: YES_NO, default: 'no' },
    snow: { label: 'Snow', options: ['none', 'ridge', 'deep'], default: 'deep' },
    colour: { label: 'Colour', options: ['cream', 'blue', 'yellow', 'pink', 'white'], default: 'cream' },
  },
  build(kit, s) {
    const { width: w, depth: d, eaves, pitch } = s
    const c = VILLAGE[s.colour]
    const frame = s.colour === 'pink' ? PART.pale : c.trim
    const z = d / 2
    const cap = s.snow === 'none' ? c.roof : ROOF.snow
    gabled(kit, { x: 0, z: 0, along: 'x', length: w, width: d, eaves, rise: pitch, wall: c.wall, roof: c.roof, boards: c.trim, snow: s.snow })
    for (const x of [-1, 1]) for (const k of [-1, 1]) kit.box([x * (w / 2), 0, k * z], [0.35, eaves, 0.35], c.trim)
    const end = kit.between(0.26, 0.34) * w
    chimney(kit, end, -0.3, eaves + pitch * 0.6, eaves + pitch + 1.5, s.colour === 'blue' ? PART.brick : c.wall, c.trim)
    kit.solidBox(0, 0, w, d, eaves + pitch)

    const front: Face = { x: 0, z, side: 0 }
    const left: Face = { x: -w / 2, z: 0, side: 3 }
    const right: Face = { x: w / 2, z: 0, side: 1 }
    const back: Face = { x: 0, z: -z, side: 2 }
    for (const f of [left, right]) {
      if (s.entrance === 'veranda') pane(kit, f, 0, 1.3, frame)
      else for (const u of [-d * 0.22, d * 0.22]) pane(kit, f, u, 1.3, frame)
      pane(kit, f, 0, eaves + 0.3, frame, 1.2, 1.4)
    }
    for (const u of [-w * 0.25, w * 0.25]) pane(kit, back, u, 1.3, frame)

    if (s.entrance === 'veranda') {
      // Planked rooms on the left with the door, an open end with a bench on the right, one long roof over both.
      const pw = w * 0.88
      const deep = 3.8
      const high = Math.min(eaves - 0.4, 4.9)
      const low = 3.7
      const room = pw * 0.66
      const rx = -pw / 2 + room / 2
      leanTo(kit, rx, z, room, deep, high, low, PART.plank)
      kit.solidBox(rx, z + deep / 2, room, deep, high)
      const f: Face = { x: rx, z: z + deep, side: 0 }
      const at = room / 2 - 1.4
      for (let u = -room / 2 + 0.7; u < at - 1.3; u += 0.8) panel(kit, f, oblong(u, 0, 0.1, low - 0.2), 0.03, PART.plankLine)
      proud(kit, f, at, 0, DOOR_W + 0.4, 3.35, 0.1, PART.pale)
      panel(kit, f, oblong(at, 0.25, DOOR_W, 2.9), 0.12, PART.rose)
      proud(kit, f, at, 0, 2.4, 0.25, 0.8, PART.stone)
      const px = pw / 2 - 0.2
      kit.box([px, 0, z + deep - 0.2], [0.35, low, 0.35], PART.plank)
      kit.solidPost(px, z + deep - 0.2, 0.3, low)
      pane(kit, front, pw / 2 - (pw - room) / 2, 1.5, PART.pale)
      kit.box([pw / 2 - (pw - room) / 2, 0.7, z + deep - 0.9], [1.9, 0.2, 0.8], PART.woodPale)
      kit.box([pw / 2 - (pw - room) / 2, 0, z + deep - 0.9], [1.5, 0.7, 0.4], PART.wood)
      leanTo(kit, 0, z - 0.05, pw + 0.8, deep + 0.7, high + 0.45, low + 0.05, cap, 0.5)
    } else if (s.entrance === 'side porch') {
      // A little room on the left, its door in the side, up two steps.
      const pw = 3.8
      const deep = 2.6
      const px = -w * 0.2
      leanTo(kit, px, z, pw, deep, 4.8, 3.6, c.wall)
      kit.solidBox(px, z + deep / 2, pw, deep, 4.8)
      pane(kit, { x: px, z: z + deep, side: 0 }, 0, 1.2, frame, 1.3, 1.4)
      const side: Face = { x: px + pw / 2, z: z + deep / 2, side: 1 }
      proud(kit, side, 0, 0, 2, 3.4, 0.1, c.trim)
      panel(kit, side, oblong(0, 0.5, 1.5, 2.7), 0.12, PART.dark)
      proud(kit, side, 0, 0, 1.9, 0.25, 1.5, PART.stone)
      proud(kit, side, 0, 0, 1.9, 0.5, 0.8, PART.stone)
      leanTo(kit, px, z - 0.05, pw + 0.7, deep + 0.6, 5.2, 3.75, c.trim, 0.3)
      if (s.snow !== 'none') leanTo(kit, px, z - 0.05, pw + 0.4, deep + 0.5, 5.5, 4.1, ROOF.snow, 0.35)
      pane(kit, front, w * 0.27, 1.3, frame)
    } else if (s.entrance === 'gabled porch') {
      const px = w * 0.17
      const pw = 4
      const deep = 3
      gabled(kit, { x: px, z: z + deep / 2 - 0.2, along: 'z', length: deep + 0.4, width: pw, eaves: 3.7, rise: 1.7, wall: c.wall, roof: c.roof, boards: c.trim, snow: s.snow === 'none' ? 'none' : 'deep', over: 0.35 })
      kit.solidBox(px, z + deep / 2, pw, deep, 5)
      door(kit, { x: px, z: z + deep, side: 0 }, 0, frame, PART.pale, 1, true)
      pane(kit, front, -w * 0.27, 1.3, frame)
    } else {
      door(kit, front, 0, frame, s.colour === 'pink' ? '#c9736a' : PART.door, 2, true)
      const deep = 2.2
      leanTo(kit, 0, z - 0.05, 3.6, deep + 0.4, 5.2, 4.3, c.trim, 0.3)
      if (s.snow !== 'none') leanTo(kit, 0, z - 0.05, 3.3, deep + 0.3, 5.45, 4.6, ROOF.snow, 0.3)
      for (const x of [-1.5, 1.5]) {
        kit.box([x, 0, z + deep], [0.25, 4.2, 0.25], frame)
        kit.box([x, 1.2, z + deep / 2], [0.15, 0.2, deep], frame)
        kit.solidPost(x, z + deep, 0.25, 4)
      }
      for (const u of [-w * 0.33, w * 0.33]) pane(kit, front, u, 1.3, frame)
    }

    if (s.dormer === 'yes') {
      // Its walls start inside the roof, its ridge runs back into it.
      const out = z * 0.72
      const y = eaves + pitch * (1 - out / z) + 0.4
      gabled(kit, { x: -w * 0.06, z: out / 2, along: 'z', length: out, width: 2.8, from: y - 0.4, eaves: y + 1.9, rise: 1.3, wall: c.wall, roof: c.roof, boards: c.trim, snow: s.snow === 'none' ? 'none' : 'deep', over: 0.3 })
      pane(kit, { x: -w * 0.06, z: out, side: 0 }, 0, y + 0.1, frame, 1.1, 1.2)
    }
  },
})

/** A plain white village house under a red roof: small or long, alone or with a second wing. */
export const villageHouse = recipe({
  label: 'Village house',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    width: { label: 'Width', min: 6, max: 12, step: 0.5, default: 8 },
    length: { label: 'Length', min: 7, max: 24, step: 0.5, default: 10.5 },
    eaves: { label: 'Wall height', min: 4, max: 7, step: 0.25, default: 5 },
    pitch: { label: 'Roof height', min: 2.5, max: 6, step: 0.25, default: 4.5 },
    chimney: { label: 'Chimney', options: YES_NO, default: 'yes' },
    wing: { label: 'Second part', options: ['none', 'side', 'corner'], default: 'none' },
    roof: { label: 'Roof', options: ['red', 'slate', 'snow'], default: 'red' },
  },
  build(kit, s) {
    const { width: w, length: d, eaves, pitch } = s
    const c = VILLAGE.white
    const roof = ROOF[s.roof]
    const wing = (x: number, z: number, along: 'x' | 'z', length: number, width: number, wall: number, rise: number) => {
      gabled(kit, { x, z, along, length, width, eaves: wall, rise, wall: c.wall, roof })
      const [bx, bz] = along === 'x' ? [length, width] : [width, length]
      kit.box([x, 0, z], [bx + 0.24, 0.6, bz + 0.24], PART.stone)
      kit.solidBox(x, z, bx, bz, wall + rise)
    }
    wing(0, 0, 'z', d, w, eaves, pitch)
    const row = (f: Face, length: number, y = 1.2) => {
      const n = Math.max(1, Math.round(length / 4.6))
      for (let i = 0; i < n; i++) pane(kit, f, ((i + 0.5) / n - 0.5) * length, y, PART.stone, WIN, WIN)
    }
    const front: Face = { x: 0, z: d / 2, side: 0 }
    door(kit, front, 0, PART.stone, PART.door, 2)
    pane(kit, front, 0, eaves + pitch * 0.08, PART.stone, 1.1, 1.4)
    if (s.wing !== 'corner') pane(kit, { x: 0, z: -d / 2, side: 2 }, 0, 1.2, PART.stone, WIN, WIN)
    row({ x: -w / 2, z: 0, side: 3 }, d)
    if (s.wing === 'none') row({ x: w / 2, z: 0, side: 1 }, d)
    else if (s.wing === 'side') {
      // A lower building against the right wall, towards the back.
      const l = Math.min(7, d * 0.7)
      const out = 5
      const z = -d / 2 + l / 2 + 0.6
      const low = eaves - 0.9
      wing(w / 2 + out / 2 - 0.3, z, 'x', out + 0.6, l, low, l * 0.42)
      pane(kit, { x: w / 2 + out, z, side: 1 }, 0, 1.1, PART.stone, WIN, WIN)
      pane(kit, { x: w / 2 + out / 2, z: z + l / 2, side: 0 }, 0, 1.1, PART.stone, WIN, WIN)
    } else {
      // Nearly as long again to the right, off the back end, set in so its eaves meet the wall.
      const z = -d / 2 + w / 2 + 0.8
      const out = d * 0.8
      wing(w / 2 + out / 2 - w / 4, z, 'x', out + w / 2, w, eaves, pitch - 0.25)
      row({ x: w / 2 + out / 2, z: z + w / 2, side: 0 }, out)
      row({ x: 0, z: -d / 2, side: 2 }, w)
      row({ x: w / 2 + out / 2, z: z - w / 2, side: 2 }, out)
      pane(kit, { x: w / 2 + out, z, side: 1 }, 0, 1.2, PART.stone, WIN, WIN)
      row({ x: w / 2, z: (d / 2 + z + w / 2) / 2, side: 1 }, d - w)
    }
    if (s.chimney === 'yes') chimney(kit, w * 0.24, kit.between(-0.3, -0.05) * d, eaves + pitch * 0.3, eaves + pitch + 0.6, c.wall, PART.stone)
    else kit.box([w * 0.24, eaves + pitch * 0.3, kit.between(-0.3, 0.2) * d], [0.5, pitch * 0.4 + 0.8, 0.5], PART.dark) // a stove pipe
  },
})

/** A church with a tower, or a hall without one. */
export const church = recipe({
  label: 'Church',
  group: 'buildings',
  sits: 'ground',
  centred: true,
  settings: {
    length: { label: 'Length', min: 9, max: 20, step: 0.5, default: 14 },
    width: { label: 'Width', min: 8, max: 13, step: 0.5, default: 11 },
    eaves: { label: 'Wall height', min: 5, max: 8, step: 0.25, default: 5.75 },
    pitch: { label: 'Roof height', min: 3.5, max: 6, step: 0.25, default: 5 },
    tower: { label: 'Tower', options: ['front', 'corner', 'none'], default: 'front' },
    spire: { label: 'Spire', min: 2.5, max: 11, step: 0.5, default: 8.5 },
    annex: { label: 'Side room', options: YES_NO, default: 'no' },
    walls: { label: 'Walls', options: ['cream', 'white'], default: 'cream' },
    roof: { label: 'Roof', options: ['snow', 'red', 'slate'], default: 'snow' },
  },
  build(kit, s) {
    const { width: w, length: d, eaves, pitch } = s
    const c = VILLAGE[s.walls]
    const roof = ROOF[s.roof]
    const ridge = eaves + pitch
    gabled(kit, { x: 0, z: 0, along: 'z', length: d, width: w, eaves, rise: pitch, wall: c.wall, roof })
    kit.solidBox(0, 0, w, d, ridge)
    const front: Face = { x: 0, z: d / 2, side: 0 }
    const bays = Math.round(d / 4.4)
    for (const side of s.annex === 'yes' ? [3] : [1, 3]) {
      const f: Face = { x: (side === 1 ? w : -w) / 2, z: 0, side }
      for (let i = 0; i < bays; i++) lancet(kit, f, ((i + 0.5) / bays - 0.5) * d, 1.5, 1.3, 3, c.trim)
    }
    if (s.annex === 'yes') {
      const l = d * 0.5
      const z = d * kit.between(0.02, 0.12)
      gabled(kit, { x: w / 2 + 1.6, z, along: 'x', length: 4, width: l, eaves: eaves - 1.4, rise: l * 0.4, wall: c.wall, roof, over: 0.4 })
      kit.solidBox(w / 2 + 1.8, z, 3.6, l, eaves)
      lancet(kit, { x: w / 2 + 3.6, z, side: 1 }, 0, 1.3, 1.2, 2.6, c.trim)
    }
    // The rounded end behind the altar.
    const e = kit.between(0.26, 0.3) * w
    const apse = (y: number, k: number): V3[] => [[-e, y, -d / 2 + 0.1], [-e * 0.7 * k, y, -d / 2 - 2.2 * k], [e * 0.7 * k, y, -d / 2 - 2.2 * k], [e, y, -d / 2 + 0.1]]
    kit.slab(apse(0, 1), apse(eaves - 1, 1), c.wall, 0)
    kit.slab(apse(eaves - 1, 1.1), apse(eaves + 0.9, 0.2), roof, 0)
    kit.solidBox(0, -d / 2 - 1, e * 1.7, 2, eaves)

    const arched = (f: Face, u: number) => {
      panel(kit, f, arch(u, 0, 3.1, 4.7), 0.06, c.trim)
      panel(kit, f, arch(u, 0.5, 2.3, 3.8), 0.1, PART.door)
      panel(kit, f, oblong(u, 0.5, 0.08, 3.4), 0.12, c.trim)
      proud(kit, f, u, 0, 3.6, 0.25, 1.3, PART.stone)
      proud(kit, f, u, 0, 3, 0.5, 0.7, PART.stone)
    }
    if (s.tower === 'none') {
      arched(front, 0)
      // A round window over the door.
      const ring = (r: number): [number, number][] => Array.from({ length: 8 }, (_, i) => [Math.sin((i * Math.PI) / 4) * r, eaves + 0.9 + Math.cos((i * Math.PI) / 4) * r])
      panel(kit, front, ring(1), 0.06, c.trim)
      panel(kit, front, ring(0.7), 0.1, PART.glass)
      return
    }
    const t = 4.8
    const corner = s.tower === 'corner'
    const tx = corner ? w / 2 - t * 0.35 : 0
    const tz = d / 2 + (corner ? 0.2 : t * 0.28)
    const bell = ridge + 0.4
    const top = bell + 3.8
    kit.box([tx, 0, tz], [t, bell, t], c.wall)
    kit.box([tx, bell - 0.2, tz], [t + 0.5, 0.45, t + 0.5], c.trim)
    kit.box([tx, bell, tz], [t - 0.3, top - bell, t - 0.3], c.wall)
    kit.solidBox(tx, tz, t, t, top)
    for (let side = 0; side < 4; side++) {
      const out = (t - 0.3) / 2
      const f: Face = { x: tx + (side === 1 ? out : side === 3 ? -out : 0), z: tz + (side === 0 ? out : side === 2 ? -out : 0), side }
      panel(kit, f, arch(0, bell + 0.7, 2.5, 2.8), 0.05, c.trim)
      panel(kit, f, arch(0, bell + 0.7, 2, 2.5), 0.09, PART.dark)
    }
    // The spire flares out over the walls.
    const r = (t / 2) * Math.SQRT2
    kit.loft([{ y: top - 0.1, r: r * 1.16, x: tx, z: tz }, { y: top + 0.25, r: r * 1.12, x: tx, z: tz }, { y: top + s.spire * 0.16, r: r * 0.8, x: tx, z: tz }, { y: top + s.spire, r: 0, x: tx, z: tz }], 4, roof, { turn: Math.PI / 4, vary: 0.04 })
    const face: Face = { x: tx, z: tz + t / 2, side: 0 }
    arched(face, 0)
    lancet(kit, face, 0, 6.2, 1.1, 2.3, c.trim)
    for (const u of corner ? [-w * 0.22] : [-w * 0.36, w * 0.36]) lancet(kit, front, u, 1.5, 1.2, 2.8, c.trim)
  },
})

const RUN = {
  length: { label: 'Length', min: 4, max: 16, step: 1, default: 8 },
  corner: { label: 'Corner', options: YES_NO, default: 'no' },
} as const

/** The straight runs a wall or fence is made of: one along x, and for a corner another along z off its left end. */
function runs(length: number, corner: 'no' | 'yes'): { x: number; z: number; along: 'x' | 'z' }[] {
  const h = length / 2
  return corner === 'no' ? [{ x: 0, z: 0, along: 'x' }] : [{ x: 0, z: -h, along: 'x' }, { x: -h, z: 0, along: 'z' }]
}

/** A low stone wall with a flat top. Lengths join end to end. */
export const stoneWall = recipe({
  label: 'Stone wall',
  group: 'props',
  sits: 'ground',
  settings: { ...RUN, height: { label: 'Height', min: 1, max: 2.5, step: 0.1, default: 1.6 }, snow: { label: 'Snow', options: YES_NO, default: 'no' } },
  build(kit, s) {
    const h = s.height
    const thick = 0.8
    for (const { x, z, along } of runs(s.length, s.corner)) {
      const size = (l: number, y: number, t: number): V3 => (along === 'x' ? [l, y, t] : [t, y, l])
      kit.box([x, 0, z], size(s.length, h - 0.25, thick), PART.stone)
      kit.box([x, h - 0.25, z], size(s.length + 0.2, 0.25, thick + 0.25), s.snow === 'yes' ? ROOF.snow : PART.cap)
      // A few darker stones in each side.
      for (let i = 0; i < Math.min(6, s.length / 2); i++) {
        const u = (((i + 0.5) / Math.min(6, s.length / 2)) - 0.5) * (s.length - 1.4) + kit.between(-0.3, 0.3)
        const side = along === 'x' ? (i % 2 ? 0 : 2) : i % 2 ? 1 : 3
        const f: Face = along === 'x' ? { x, z: z + (side ? -thick : thick) / 2, side } : { x: x + (side === 1 ? thick : -thick) / 2, z, side }
        panel(kit, f, oblong(u, kit.between(0.2, h - 0.8), kit.between(0.6, 0.9), 0.35), 0.03, PART.stoneDark)
      }
      const [w, , d] = size(s.length, h, thick)
      kit.solidBox(x, z, w, d, h)
    }
  },
})

/** A wooden fence of posts and two rails. Lengths join end to end. */
export const fence = recipe({
  label: 'Fence',
  group: 'props',
  sits: 'ground',
  settings: { ...RUN, height: { label: 'Height', min: 1, max: 2.5, step: 0.1, default: 1.7 } },
  build(kit, s) {
    for (const { x, z, along } of runs(s.length, s.corner)) {
      const put = (u: number, y: number, l: number, h: number, t: number, colour: string) => kit.box(along === 'x' ? [x + u, y, z] : [x, y, z + u], along === 'x' ? [l, h, t] : [t, h, l], colour)
      const n = Math.max(2, Math.round(s.length / 2.7))
      for (let i = along === 'z' ? 1 : 0; i <= n; i++) put((i / n - 0.5) * s.length, 0, 0.3, s.height + kit.between(-0.1, 0.1), 0.3, PART.wood)
      for (const y of [0.4, 0.78]) put(0, s.height * y - 0.1, s.length, 0.22, 0.12, PART.woodPale)
      kit.solidBox(x, z, along === 'x' ? s.length : 0.3, along === 'x' ? 0.3 : s.length, s.height)
    }
  },
})
