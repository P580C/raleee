import type { Kit, V3 } from '../kit'
import { BUILDING, GATE } from '../palette'
import { recipe } from '../recipe'

/** Letters as blocks on a grid 5 high: x, y, width, height. Only what the gates say. */
const LETTERS: Record<string, { w: number; parts: [number, number, number, number][] }> = {
  A: { w: 3, parts: [[0, 0, 1, 5], [2, 0, 1, 5], [1, 4, 1, 1], [1, 2, 1, 1]] },
  F: { w: 3, parts: [[0, 0, 1, 5], [1, 4, 2, 1], [1, 2, 1, 1]] },
  H: { w: 3, parts: [[0, 0, 1, 5], [2, 0, 1, 5], [1, 2, 1, 1]] },
  I: { w: 1, parts: [[0, 0, 1, 5]] },
  N: { w: 4, parts: [[0, 0, 1, 5], [3, 0, 1, 5], [1, 3, 1, 1], [2, 2, 1, 1]] },
  R: { w: 3, parts: [[0, 0, 1, 5], [1, 4, 1, 1], [2, 3, 1, 1], [1, 2, 1, 1], [2, 0, 1, 2]] },
  S: { w: 3, parts: [[0, 4, 3, 1], [0, 3, 1, 1], [0, 2, 3, 1], [2, 1, 1, 1], [0, 0, 3, 1]] },
  T: { w: 3, parts: [[0, 4, 3, 1], [1, 0, 1, 4]] },
}

/** Legs start this far below the Road, so none float where it slopes. */
const SUNK = -0.5

/** A flat patch on the front (`side` 1) or back (-1) of the beam, reading left to right from that side. */
function patch(kit: Kit, side: number, z: number, x: number, y: number, w: number, h: number, colour: string): void {
  const at = (px: number, py: number): V3 => [px * side, py, z * side]
  const [a, b, c, d] = [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]
  kit.tri(a, b, c, [0, y, 0], colour, 0)
  kit.tri(a, c, d, [0, y, 0], colour, 0)
}

/** A gate across the Road: two legs and a beam. The front (+z) faces the cars coming. */
export const gate = recipe({
  label: 'Gate',
  group: 'gates',
  sits: 'road',
  settings: {
    span: { label: 'Between legs', min: 16, max: 24, step: 0.5, default: 20 },
    height: { label: 'Height under', min: 4.5, max: 8, step: 0.25, default: 5.5 },
    beam: { label: 'Beam', min: 1.5, max: 3.5, step: 0.1, default: 2.4 },
    words: { label: 'Words', options: ['none', 'start', 'finish'], default: 'none' },
    pattern: { label: 'Pattern', options: ['plain', 'chequers', 'stripes'], default: 'plain' },
    colour: { label: 'Colour', options: ['red', 'yellow', 'blue', 'green'], default: 'red' },
  },
  build(kit, s) {
    const leg = 1
    const thick = 0.9
    const half = s.span / 2 + leg
    for (const side of [-1, 1]) {
      const x = side * (half - leg / 2)
      kit.box([x, SUNK, 0], [leg, s.height + s.beam - SUNK - 0.2, leg], GATE.leg)
      // The seed varies the weights that hold the legs down.
      const w = kit.between(1.5, 1.8)
      const d = kit.between(2, 2.8)
      kit.box([x, SUNK, 0], [w, 0.7 - SUNK, d], BUILDING.concrete)
      kit.solidBox(x, 0, w, d, s.height + s.beam)
    }
    kit.box([0, s.height, 0], [half * 2 + 0.4, s.beam, thick + 0.4], GATE[s.colour])

    const z = thick / 2 + 0.25
    const ink = s.colour === 'yellow' ? GATE.leg : GATE.white
    const letters = s.words === 'none' ? [] : [...s.words.toUpperCase()].map((c) => LETTERS[c])
    const unit = (s.beam * 0.64) / 5
    const wide = letters.reduce((n, l) => n + l.w + 1, -1) * unit
    const low = s.height + s.beam * 0.18
    // The pattern fills what the words leave free.
    const from = letters.length ? wide / 2 + unit * 3 : 0
    for (const side of [-1, 1]) {
      let x = -wide / 2
      for (const l of letters) {
        for (const [px, py, w, h] of l.parts) patch(kit, side, z, x + px * unit, low + py * unit, w * unit, h * unit, ink)
        x += (l.w + 1) * unit
      }
      if (s.pattern === 'plain') continue
      const cell = s.pattern === 'chequers' ? s.beam / 2 : s.beam * 0.6
      const n = Math.floor((half - from) / cell)
      for (const end of [-1, 1]) {
        for (let i = 0; i < n; i++) {
          const left = end > 0 ? half - (i + 1) * cell : -half + i * cell
          if (s.pattern === 'chequers') patch(kit, side, z, left, s.height + (i % 2) * cell, cell, cell, GATE.white)
          else if (i % 2 === 0) patch(kit, side, z, left, s.height, cell, s.beam, ink)
        }
      }
    }
  },
})
