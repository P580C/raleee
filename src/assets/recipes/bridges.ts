import type { Kit, V3 } from '../kit'
import { BRIDGE } from '../palette'
import { recipe } from '../recipe'

/**
 * Bridges dress a stretch of Road that crosses a valley: the Road itself stays the driving surface. They run
 * along z, and are bent to follow the Road when placed, so long parts are cut into short pieces.
 */

/** The parapets' inner faces stand this far from the middle of the Road, just outside its edge line (m). */
const INSIDE = 7.6
/** The deck's top is hidden this far under the Road (m). */
const DECK_TOP = -0.12
/** Longest piece of anything running along the Road (m). */
const PIECE = 5.4

const SETTINGS = {
  length: { label: 'Length', min: 16, max: 32, step: 4, default: 32 },
  supports: { label: 'Supports shown', min: 2.5, max: 7.5, step: 2.5, default: 5 },
} as const

/** A box running the whole length, cut into pieces: its middle across the Road, bottom, width and height. */
function along(kit: Kit, x: number, y: number, w: number, h: number, length: number, colour: string, ends = true): void {
  const n = Math.ceil(length / PIECE)
  const ring = (z: number): V3[] => [
    [x - w / 2, y, z],
    [x + w / 2, y, z],
    [x + w / 2, y + h, z],
    [x - w / 2, y + h, z],
  ]
  const face = (a: V3, b: V3, c: V3, d: V3, inside: V3) => {
    kit.tri(a, b, c, inside, colour, 0)
    kit.tri(a, c, d, inside, colour, 0)
  }
  for (let i = 0; i < n; i++) {
    const z0 = (i / n - 0.5) * length
    const z1 = ((i + 1) / n - 0.5) * length
    const a = ring(z0)
    const b = ring(z1)
    const inside: V3 = [x, y + h / 2, (z0 + z1) / 2]
    // The underside is never seen.
    for (let k = 1; k < 4; k++) face(a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k], inside)
    if (ends && i === 0) face(a[0], a[1], a[2], a[3], inside)
    if (ends && i === n - 1) face(b[0], b[1], b[2], b[3], inside)
  }
}

/** The top of the deck, as dark as the Road that hides it once the bridge is placed. */
function deckTop(kit: Kit, length: number): void {
  const n = Math.ceil(length / PIECE)
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n - 0.5) * length, ((i + 1) / n - 0.5) * length]
    const under: V3 = [0, -9, (a + b) / 2]
    const [p, q, r, s]: V3[] = [[-INSIDE, DECK_TOP, a], [INSIDE, DECK_TOP, a], [INSIDE, DECK_TOP, b], [-INSIDE, DECK_TOP, b]]
    kit.tri(p, q, r, under, BRIDGE.road, 0)
    kit.tri(p, r, s, under, BRIDGE.road, 0)
  }
}

/** Supports spread evenly along the bridge, about `gap` apart. */
const spaced = (length: number, gap: number) => {
  const n = Math.round(length / gap)
  return Array.from({ length: n }, (_, i) => ((i + 0.5) / n - 0.5) * length)
}

/** The parapets, as something to hit: each piece on its own, so they can follow a bend. */
function solidSides(kit: Kit, width: number, bottom: number, top: number, length: number): void {
  const n = Math.ceil(length / PIECE)
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) kit.solidBox(side * (INSIDE + width / 2), ((i + 0.5) / n - 0.5) * length, width, length / n, top, bottom)
  }
}

/** A stone bridge: thick parapets with posts, on piers that spread out under the deck. */
export const stoneBridge = recipe({
  label: 'Stone bridge',
  group: 'bridges',
  sits: 'road',
  settings: {
    ...SETTINGS,
    parapet: { label: 'Wall height', min: 0.8, max: 2, step: 0.1, default: 1.1 },
    colour: { label: 'Stone', options: ['sand', 'grey'], default: 'sand' },
  },
  build(kit, s) {
    const c = BRIDGE[s.colour]
    const wall = 0.8
    const deck = -1.3
    const half = INSIDE + wall
    for (const side of [-1, 1]) {
      const x = side * (INSIDE + wall / 2)
      along(kit, x, deck, wall, s.parapet - deck, s.length, c.wall)
      along(kit, side * (half + 0.12), -0.45, 0.24, 0.4, s.length, c.trim)
      const posts = Math.round(s.length / 8)
      for (let i = 0; i <= posts; i++) {
        // The seed varies the posts' caps a little, as if cut by hand.
        const tall = s.parapet + kit.between(0.3, 0.5)
        const z = Math.max(-s.length / 2 + 0.55, Math.min(s.length / 2 - 0.55, (i / posts - 0.5) * s.length))
        kit.box([side * (INSIDE + 0.45), 0, z], [0.9, tall, 1.1], c.trim)
      }
    }
    deckTop(kit, s.length)
    solidSides(kit, wall, deck, s.parapet, s.length)

    const low = -s.supports - 0.5
    for (const z of spaced(s.length, 8)) {
      const at = (y: number, w: number, d: number): V3[] => [
        [-w / 2, y, z - d / 2],
        [w / 2, y, z - d / 2],
        [w / 2, y, z + d / 2],
        [-w / 2, y, z + d / 2],
      ]
      kit.block(at(low, 15, 1.8), at(deck, 15, 1.8), c.pier)
      kit.block(at(deck - 1.4, 15.1, 1.9), at(deck + 0.02, 15.6, 5.4), c.pier)
      kit.solidBox(0, z, 15, 1.8, deck, low)
    }
  },
})

/** A timber bridge: post and rail sides, on leaning trestle legs. */
export const timberBridge = recipe({
  label: 'Timber bridge',
  group: 'bridges',
  sits: 'road',
  settings: {
    ...SETTINGS,
    rail: { label: 'Rail height', min: 1, max: 2, step: 0.1, default: 1.3 },
    colour: { label: 'Timber', options: ['brown', 'pale'], default: 'brown' },
  },
  build(kit, s) {
    const c = BRIDGE[s.colour]
    const wall = 0.4
    const deck = -0.7
    for (const side of [-1, 1]) {
      const x = side * (INSIDE + wall / 2)
      along(kit, x + side * 0.1, deck, 0.6, DECK_TOP - deck, s.length, c.deck, false)
      along(kit, x, s.rail - 0.3, 0.25, 0.3, s.length, c.rail, false)
      along(kit, x, s.rail * 0.45, 0.2, 0.22, s.length, c.rail, false)
      const posts = Math.ceil(s.length / PIECE)
      for (let i = 0; i <= posts; i++) {
        const z = Math.max(-s.length / 2 + 0.2, Math.min(s.length / 2 - 0.2, (i / posts - 0.5) * s.length))
        kit.box([x + side * 0.1, deck, z], [0.4, s.rail - deck + kit.between(0.1, 0.25), 0.4], c.post)
      }
    }
    deckTop(kit, s.length)
    solidSides(kit, wall, deck, s.rail, s.length)

    const low = -s.supports - 0.5
    for (const z of spaced(s.length, 10)) {
      kit.box([0, deck - 0.5, z], [16.2, 0.6, 0.7], c.post)
      for (const side of [-1, 1]) {
        const leg = (y: number, x: number): V3[] => [
          [side * x - 0.35, y, z - 0.35],
          [side * x + 0.35, y, z - 0.35],
          [side * x + 0.35, y, z + 0.35],
          [side * x - 0.35, y, z + 0.35],
        ]
        kit.block(leg(low, 8), leg(deck, 6.6), c.post)
        kit.limb([side * 7.1, deck - 0.4, z], [side * 2.5, deck - 2, z], 0.22, 0.22, c.rail, 3)
        kit.solidBox(side * 7.3, z, 1.6, 0.8, deck, low)
      }
    }
  },
})
