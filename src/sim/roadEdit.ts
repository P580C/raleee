/**
 * Editing a Stage's Road by hand: painting Surfaces along it and lifting or lowering it. Pure data and maths
 * (no three.js). Both change the piece list in place; the caller keeps the undo snapshot.
 */
import { LEVEL, pieceAt, pieceLength, type Piece, type PieceLayout } from './pieces'
import type { SurfaceName } from './track'

/** Length of the slices a piece is painted in (m): short enough to feel like a brush. */
const SLICE = 8

/** How many slices a piece is painted in. A roundabout is one: its whole ring shares a Surface. */
export function paintSlices(p: Piece): number {
  return p.k === 'roundabout' ? 1 : Math.max(1, Math.round(pieceLength(p) / SLICE))
}

/**
 * Paint the Road between distances s0 and s1 (from the start of the lead-in, as PieceLayout.pieceS). Every
 * piece must already carry its own Surface. Returns whether anything changed.
 */
export function paintRoad(pieces: Piece[], layout: PieceLayout, s0: number, s1: number, surface: SurfaceName): boolean {
  let changed = false
  const from = Math.min(s0, s1)
  const to = Math.max(s0, s1)
  pieces.forEach((p, i) => {
    const a = layout.pieceS[i]
    const len = layout.pieceS[i + 1] - a
    if (to <= a || from >= a + len) return
    const n = paintSlices(p)
    const old = p.paint
    const slices = Array.from({ length: n }, (_, k) => (old?.length ? old[Math.floor((k * old.length) / n)] : p.surface) ?? 'tarmac')
    let hit = false
    for (let k = 0; k < n; k++) {
      // A slice takes the paint when the brush covers its middle.
      const mid = a + ((k + 0.5) * len) / n
      if (n > 1 && (mid < from || mid > to)) continue
      if (slices[k] !== surface) {
        slices[k] = surface
        hit = true
      }
    }
    if (!hit) return
    changed = true
    p.surface = slices[0]
    if (slices.every((x) => x === slices[0])) delete p.paint
    else p.paint = slices
  })
  return changed
}

/** Road height at each joint between pieces (m), the start line first. */
export function jointHeights(pieces: Piece[]): number[] {
  const out = [0]
  for (const p of pieces) out.push(out[out.length - 1] + (p.k === 'roundabout' ? 0 : (p.rise ?? 0)))
  return out
}

/** The piece a point on the Road belongs to; the lead-in counts as the first and the run-out as the last. */
export function pieceNear(layout: PieceLayout, count: number, s: number): number {
  return Math.max(0, Math.min(count - 1, pieceAt(layout, s)))
}

/**
 * Lift (or lower) piece `i`, and `spread` pieces either side of it, by whole levels. The pieces next to them
 * become ramps of at most one level each, and roundabouts stay level, so the Road stays joined. The start
 * line never moves, which limits how far the first few pieces can go. Returns the levels it really moved.
 */
export function liftRoad(pieces: Piece[], i: number, spread: number, levels: number): number {
  const n = pieces.length
  if (!n) return 0
  const was = jointHeights(pieces)
  // Steeper ramps than one level a piece (from old or hand-written Stages) are left as they are.
  const lim = pieces.map((p) => (p.k === 'roundabout' ? 0 : Math.max(LEVEL, Math.abs(p.rise ?? 0))))
  const a = Math.max(1, i - spread)
  const b = Math.min(n, i + spread + 1)
  let reach = 0
  for (let k = 0; k < a; k++) reach += lim[k]
  const steps = (h: number) => Math.floor(h / LEVEL + 1e-6)
  const k = Math.max(-steps(reach + was[a]), Math.min(steps(reach - was[a]), Math.round(levels)))
  const now = was.slice()
  for (let j = a; j <= b; j++) now[j] = was[j] + k * LEVEL
  const clamp = (h: number, by: number, l: number) => Math.max(by - l, Math.min(by + l, h))
  for (let j = a - 1; j >= 0; j--) now[j] = clamp(was[j], now[j + 1], lim[j])
  for (let j = b + 1; j <= n; j++) now[j] = clamp(was[j], now[j - 1], lim[j - 1])
  pieces.forEach((p, j) => {
    const rise = now[j + 1] - now[j]
    if (Math.abs(rise) > 1e-6) p.rise = rise
    else delete p.rise
  })
  return k || 0
}
