import type { Kit, V3 } from '../kit'
import { BUILDING } from '../palette'
import { recipe } from '../recipe'

// The front of a building faces +z.
const FRONT = 0
const SIDES = [1, 3]
/** How far windows, doors and trim stand proud of the wall (m). */
const PROUD = 0.08

/** A window or door on one side (0 front, 1 right, 2 back, 3 left) of walls `w` by `d`, `u` along from its middle. */
function onWall(kit: Kit, w: number, d: number, side: number, u: number, y: number, width: number, height: number, colour: string): void {
  if (side % 2) kit.box([(side === 1 ? 1 : -1) * (w / 2), y, u], [PROUD * 2, height, width], colour)
  else kit.box([u, y, (side === 0 ? 1 : -1) * (d / 2)], [width, height, PROUD * 2], colour)
}

/** `n` places spread evenly along a wall. */
const spread = (n: number, length: number) => Array.from({ length: n }, (_, i) => ((i + 0.5) / n - 0.5) * length)

/** A flat roof with a raised edge, and the boxes of machinery that sit on it. */
function flatRoof(kit: Kit, w: number, d: number, y: number, edge: string, units: number): void {
  kit.box([0, y, 0], [w + 0.4, 0.6, d + 0.4], edge)
  kit.box([0, y + 0.6, 0], [w - 0.4, 0.05, d - 0.4], BUILDING.roof)
  // Each has its own strip of roof, so they never overlap.
  for (const x of spread(units, w * 0.8)) {
    const size = Math.min(2.4, (w * 0.8) / units - 0.4)
    const free = d / 2 - size / 2 - 0.8
    kit.box([x, y + 0.6, kit.between(-free, free)], [size, kit.between(0.9, 1.5), size * kit.between(0.7, 1)], BUILDING.white)
  }
}

/** A small house with a pitched roof, its ridge running front to back. */
export const house = recipe({
  label: 'House',
  group: 'buildings',
  sits: 'ground',
  settings: {
    width: { label: 'Width', min: 6, max: 14, step: 0.5, default: 8 },
    depth: { label: 'Depth', min: 6, max: 16, step: 0.5, default: 10 },
    floors: { label: 'Floors', min: 1, max: 3, step: 1, default: 1 },
    pitch: { label: 'Roof height', min: 1.5, max: 6, step: 0.25, default: 3.5 },
    walls: { label: 'Walls', options: ['cream', 'white', 'blue', 'red'], default: 'cream' },
    roof: { label: 'Roof', options: ['red', 'slate', 'teal', 'snow'], default: 'red' },
  },
  build(kit, s) {
    const { width: w, depth: d } = s
    const storey = 4
    const top = s.floors * storey + 0.4
    const walls = BUILDING[s.walls]
    // Pale panes show up better on strong wall colours.
    const glass = s.walls === 'blue' || s.walls === 'red' ? BUILDING.trim : BUILDING.window
    const x = w / 2
    const z = d / 2
    kit.box([0, 0, 0], [w, top, d], walls)
    for (const e of [-z, z]) kit.tri([-x, top, e], [x, top, e], [0, top + s.pitch, e], [0, top, 0], walls, 0)

    // Two roof slabs meeting at the ridge, hanging over the walls all round.
    const over = 0.7
    const drop = (over * s.pitch) / x
    const thick = 0.35
    for (const side of [-1, 1]) {
      const under: V3[] = [
        [0, top + s.pitch, -z - over],
        [side * (x + over), top - drop, -z - over],
        [side * (x + over), top - drop, z + over],
        [0, top + s.pitch, z + over],
      ]
      kit.block(under, under.map(([px, py, pz]): V3 => [px, py + thick, pz]), BUILDING[s.roof])
    }

    // The chimney starts inside the roof, wherever along it the seed puts it.
    const cx = x * 0.45 * (kit.rand() < 0.5 ? -1 : 1)
    kit.box([cx, top, kit.between(-0.3, 0.3) * d], [1.1, s.pitch + 1.2, 1.1], BUILDING.brick)

    const door = w * 0.22 * (kit.rand() < 0.5 ? -1 : 1)
    onWall(kit, w, d, FRONT, door, 0, 1.6, 2.9, BUILDING.door)
    for (let f = 0; f < s.floors; f++) {
      const y = f * storey + 1.5
      for (const u of [-w * 0.22, w * 0.22]) {
        if (f > 0 || u !== door) onWall(kit, w, d, FRONT, u, y, 1.6, 1.6, glass)
        onWall(kit, w, d, 2, u, y, 1.6, 1.6, glass)
      }
      for (const side of SIDES) for (const u of spread(Math.round(d / 4.5), d)) onWall(kit, w, d, side, u, y, 1.6, 1.6, glass)
    }
    kit.solidBox(0, 0, w, d, top + s.pitch)
  },
})

/** A one-storey shop: glass front, coloured band round the top and a striped awning. */
export const shop = recipe({
  label: 'Shop',
  group: 'buildings',
  sits: 'ground',
  settings: {
    width: { label: 'Width', min: 7, max: 20, step: 0.5, default: 11 },
    depth: { label: 'Depth', min: 6, max: 14, step: 0.5, default: 9 },
    height: { label: 'Height', min: 4, max: 7, step: 0.25, default: 5 },
    awning: { label: 'Awning', min: 1, max: 3, step: 0.25, default: 2 },
    units: { label: 'Roof boxes', min: 0, max: 3, step: 1, default: 1 },
    colour: { label: 'Colour', options: ['red', 'blue', 'teal'], default: 'red' },
  },
  build(kit, s) {
    const { width: w, depth: d, height: h } = s
    const band = 1.3
    const eaves = h - band
    kit.box([0, 0, 0], [w, eaves, d], BUILDING.white)
    kit.box([0, eaves, 0], [w + 0.3, band, d + 0.3], BUILDING[s.colour])
    flatRoof(kit, w, d, h, BUILDING[s.colour], s.units)

    // The seed picks which end the door is.
    const end = kit.rand() < 0.5 ? -1 : 1
    const doorAt = end * (w / 2 - 1.5)
    onWall(kit, w, d, FRONT, doorAt, 0, 1.8, eaves - 0.5, BUILDING.door)
    onWall(kit, w, d, FRONT, -end * 1.3, 0.7, w - 4.2, eaves - 1.2, BUILDING.window)
    for (const side of SIDES) for (const u of spread(2, d)) onWall(kit, w, d, side, u, 0.9, d * 0.32, eaves - 1.4, BUILDING.window)

    // Awning: an odd number of sloping stripes, so both ends match.
    const stripes = 2 * Math.round(w / 2.6) + 1
    const each = (w + 0.3) / stripes
    const z = d / 2 + 0.15
    spread(stripes, w + 0.3).forEach((x, i) => {
      const under: V3[] = [
        [x - each / 2, eaves + 0.1, z],
        [x + each / 2, eaves + 0.1, z],
        [x + each / 2, eaves - 0.8, z + s.awning],
        [x - each / 2, eaves - 0.8, z + s.awning],
      ]
      kit.block(under, under.map(([px, py, pz]): V3 => [px, py + 0.25, pz]), i % 2 ? BUILDING.white : BUILDING[s.colour])
    })
    kit.box([-doorAt, 0, z + 0.6], [kit.between(1.2, 1.8), 0.8, 0.8], BUILDING.concrete) // planter
    kit.solidBox(0, 0, w, d, h)
  },
})

/** A glass office block, banded at each floor. */
export const office = recipe({
  label: 'Office block',
  group: 'buildings',
  sits: 'ground',
  settings: {
    width: { label: 'Width', min: 10, max: 28, step: 1, default: 18 },
    depth: { label: 'Depth', min: 10, max: 28, step: 1, default: 14 },
    floors: { label: 'Floors', min: 1, max: 6, step: 1, default: 3 },
    units: { label: 'Roof boxes', min: 0, max: 4, step: 1, default: 3 },
    colour: { label: 'Glass', options: ['teal', 'window', 'slate'], default: 'teal' },
  },
  build(kit, s) {
    const { width: w, depth: d } = s
    const storey = 4
    const h = s.floors * storey
    kit.box([0, 0, 0], [w, h, d], BUILDING[s.colour])
    for (let f = 1; f < s.floors; f++) kit.box([0, f * storey - 0.15, 0], [w + PROUD * 2, 0.3, d + PROUD * 2], BUILDING.trim)
    // Upright bars between the panes; the corners stay glass.
    for (let side = 0; side < 4; side++) {
      const length = side % 2 ? d : w
      const panes = Math.round(length / 4)
      for (let i = 1; i < panes; i++) onWall(kit, w, d, side, (i / panes - 0.5) * length, 0, 0.2, h, BUILDING.trim)
    }
    // The door fills most of one pane, not at a corner.
    const panes = Math.round(w / 4)
    const pane = 1 + Math.floor(kit.rand() * (panes - 2))
    onWall(kit, w, d, FRONT, ((pane + 0.5) / panes - 0.5) * w, 0, w / panes - 0.8, 3.2, BUILDING.slate)
    flatRoof(kit, w, d, h, BUILDING.trim, s.units)
    kit.solidBox(0, 0, w, d, h)
  },
})

/** A bus shelter: a roof on two end walls, with a bench and a glass back. Open at the front. */
export const busShelter = recipe({
  label: 'Bus shelter',
  group: 'buildings',
  sits: 'ground',
  settings: {
    width: { label: 'Width', min: 5, max: 12, step: 0.5, default: 7 },
    height: { label: 'Height', min: 3.5, max: 5.5, step: 0.25, default: 4 },
    roof: { label: 'Roof', options: ['teal', 'red', 'blue', 'snow'], default: 'teal' },
  },
  build(kit, s) {
    const { width: w, height: h } = s
    const d = 3
    const wall = 0.4
    for (const side of [-1, 1]) {
      const x = side * (w / 2 - wall / 2)
      kit.box([x, 0, 0], [wall, h, d], BUILDING.concrete)
      kit.solidBox(x, 0, wall, d, h)
    }
    kit.box([0, 0.5, -d / 2 + 0.1], [w - wall * 2, h - 1, 0.15], BUILDING.glass)
    kit.solidBox(0, -d / 2 + 0.2, w, 0.4, h)
    // The roof tips back a little, as if to shed rain.
    const at = (y: number): V3[] => [
      [-w / 2 - 0.5, y, -d / 2 - 0.4],
      [w / 2 + 0.5, y, -d / 2 - 0.4],
      [w / 2 + 0.5, y + 0.5, d / 2 + 0.8],
      [-w / 2 - 0.5, y + 0.5, d / 2 + 0.8],
    ]
    kit.block(at(h - 0.1), at(h + 0.25), BUILDING[s.roof])
    const bench = w * kit.between(0.45, 0.6)
    kit.box([(w / 2 - wall - bench / 2) * kit.between(-0.8, 0.8), 0.7, -d / 2 + 0.75], [bench, 0.25, 0.8], BUILDING.door)
  },
})
