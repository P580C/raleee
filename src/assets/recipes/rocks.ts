import type { Paint, Ring } from '../kit'
import { ROCK } from '../palette'
import { recipe } from '../recipe'

const COLOUR = { label: 'Colour', options: ['red', 'grey', 'sand'], default: 'red' } as const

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
