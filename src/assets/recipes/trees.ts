import type { Ring, V3 } from '../kit'
import { PALETTE } from '../palette'
import { recipe } from '../recipe'

const PINE_GREEN = { green: PALETTE.pine, olive: PALETTE.olive } as const
const LEAF = { green: PALETTE.leaf, autumn: PALETTE.autumn, forest: PALETTE.forest, moss: PALETTE.moss } as const

/** A pine: cones stacked up a short trunk, with snow lying on the upper part of each if you like. */
export const pine = recipe({
  label: 'Pine',
  group: 'trees',
  sits: 'ground',
  settings: {
    height: { label: 'Height', min: 4, max: 18, step: 0.5, default: 11 },
    width: { label: 'Width', min: 0.5, max: 1.6, step: 0.05, default: 1 },
    tiers: { label: 'Tiers', min: 1, max: 5, step: 1, default: 3 },
    trunk: { label: 'Bare trunk', min: 0.05, max: 0.35, step: 0.01, default: 0.1 },
    rough: { label: 'Roughness', min: 0, max: 0.4, step: 0.02, default: 0.12 },
    snow: { label: 'Snow', min: 0, max: 1, step: 0.05, default: 0 },
    colour: { label: 'Colour', options: ['green', 'olive'], default: 'green' },
  },
  build(kit, s) {
    const bare = s.height * s.trunk
    const trunkR = s.height * 0.035
    kit.loft([{ y: 0, r: trunkR }, { y: bare + s.height * 0.1, r: trunkR * 0.8 }], 5, PALETTE.bark)
    kit.solidPost(0, 0, Math.max(0.35, trunkR), s.height)
    const leaves = s.height - bare
    const step = leaves / (s.tiers + 0.8)
    for (let i = 0; i < s.tiers; i++) {
      const y0 = bare + i * step
      const y1 = i === s.tiers - 1 ? s.height : y0 + step * 1.8
      const r = s.height * 0.21 * s.width * (1 - (0.62 * i) / s.tiers)
      // Snow covers the tier from its tip down to `line`.
      const line = y1 - (y1 - y0) * 0.85 * s.snow
      const rings: Ring[] = [{ y: y0, r }]
      if (s.snow > 0) rings.push({ y: line, r: (r * (y1 - line)) / (y1 - y0) })
      rings.push({ y: y1, r: 0 })
      kit.loft(rings, 6, (_, y) => (s.snow > 0 && y > line ? PALETTE.snow : PINE_GREEN[s.colour]), {
        turn: i * 0.6 + kit.between(0, 1),
        rough: Math.min(s.rough, r * 0.2),
      })
    }
  },
})

/** A round-headed tree on a thin trunk. */
export const roundTree = recipe({
  label: 'Round tree',
  group: 'trees',
  sits: 'ground',
  settings: {
    height: { label: 'Height', min: 3, max: 14, step: 0.5, default: 8 },
    width: { label: 'Width', min: 0.5, max: 1.6, step: 0.05, default: 1 },
    trunk: { label: 'Bare trunk', min: 0.1, max: 0.5, step: 0.01, default: 0.28 },
    rough: { label: 'Roughness', min: 0, max: 0.3, step: 0.01, default: 0.09 },
    colour: { label: 'Colour', options: ['green', 'autumn', 'forest', 'moss'], default: 'green' },
  },
  build(kit, s) {
    const bare = s.height * s.trunk
    const trunkR = s.height * 0.032
    const tall = (s.height - bare) / 2
    kit.loft([{ y: 0, r: trunkR }, { y: bare + tall * 0.4, r: trunkR * 0.7 }], 5, PALETTE.bark)
    kit.solidPost(0, 0, Math.max(0.35, trunkR), s.height)
    const r = s.height * 0.27 * s.width
    kit.lump([0, bare + tall, 0], [r, tall, r], LEAF[s.colour], { fine: true, rough: s.rough, turn: kit.between(0, Math.PI * 2) })
  },
})

/** A bare tree for sandy ground: a leaning trunk and a few forked branches. */
export const deadTree = recipe({
  label: 'Dead tree',
  group: 'trees',
  sits: 'ground',
  settings: {
    height: { label: 'Height', min: 3, max: 12, step: 0.5, default: 7 },
    branches: { label: 'Branches', min: 2, max: 9, step: 1, default: 6 },
    spread: { label: 'Spread', min: 0.3, max: 1.3, step: 0.05, default: 0.8 },
    lean: { label: 'Lean', min: 0, max: 0.3, step: 0.01, default: 0.08 },
  },
  build(kit, s) {
    const trunkR = s.height * 0.045
    const dir = kit.between(0, Math.PI * 2)
    const topY = s.height * 0.72
    const at = (k: number): V3 => [Math.sin(dir) * s.lean * s.height * k, topY * k, Math.cos(dir) * s.lean * s.height * k]
    const tip = at(1)
    kit.loft([{ y: 0, r: trunkR }, { y: topY, r: trunkR * 0.35, x: tip[0], z: tip[2] }], 5, PALETTE.deadWood)
    kit.solidPost(0, 0, Math.max(0.35, trunkR), s.height)
    const first = kit.between(0, Math.PI * 2)
    for (let i = 0; i < s.branches; i++) {
      const k = 0.45 + (0.55 * (i + 1)) / s.branches
      const from = at(k)
      const a = first + i * 2.4
      const rise = s.height * 0.28 * kit.between(0.8, 1)
      const out = rise * s.spread
      const to: V3 = [from[0] + Math.sin(a) * out, from[1] + rise, from[2] + Math.cos(a) * out]
      const r = trunkR * (0.75 - 0.4 * k)
      kit.limb(from, to, r, r * 0.3, PALETTE.deadWood)
      // A twig off the middle of each branch.
      const mid: V3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
      const b = a + (i % 2 ? 1 : -1)
      kit.limb(mid, [mid[0] + Math.sin(b) * out * 0.5, mid[1] + rise * 0.4, mid[2] + Math.cos(b) * out * 0.5], r * 0.6, r * 0.2, PALETTE.deadWood)
    }
  },
})

/** A low bush: a few leafy lumps growing together. */
export const bush = recipe({
  label: 'Bush',
  group: 'trees',
  sits: 'ground',
  centred: true,
  settings: {
    size: { label: 'Size', min: 1, max: 3, step: 0.1, default: 1.6 },
    lumps: { label: 'Lumps', min: 1, max: 5, step: 1, default: 3 },
    colour: { label: 'Colour', options: ['forest', 'moss', 'green', 'autumn'], default: 'forest' },
  },
  build(kit, s) {
    const first = kit.between(0, Math.PI * 2)
    for (let i = 0; i < s.lumps; i++) {
      const r = s.size * (i ? kit.between(0.55, 0.75) : 1)
      const a = first + i * 2.3
      const away = i ? s.size * 0.85 : 0
      const points = kit.lump([Math.sin(a) * away, r * 0.55, Math.cos(a) * away], [r, r * 0.85, r], LEAF[s.colour], { rough: 0.1, rooted: true, turn: a })
      kit.solidAround(points)
    }
  },
})
