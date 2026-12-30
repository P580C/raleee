/**
 * Editing a Stage's Road by hand: painting Surfaces along it, lifting or lowering it, and stamping roundabouts
 * on it. Pure data and maths (no three.js). Painting and lifting change the piece list in place; the caller
 * keeps the undo snapshot.
 */
import { findOverlaps, layoutPieces, LEVEL, pieceAt, pieceLength, type Piece, type PieceLayout, type PieceTrackData, type Turn } from './pieces'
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

/** Joint heights brought back within what each piece can climb, working on from the start line. */
function relevel(pieces: Piece[], want: number[]): void {
  let h = 0
  pieces.forEach((p, j) => {
    const lim = p.k === 'roundabout' ? 0 : Math.max(LEVEL, Math.abs(p.rise ?? 0))
    const next = Math.max(h - lim, Math.min(h + lim, want[j + 1]))
    if (Math.abs(next - h) > 1e-6) p.rise = next - h
    else delete p.rise
    h = next
  })
}

/** Put `put` in place of `count` pieces from `i`, keeping the Road's height either side as near as it can be. */
function splice(pieces: Piece[], i: number, count: number, put: Piece[]): Piece[] {
  const hs = jointHeights(pieces)
  const out = pieces.map((p) => ({ ...p }))
  out.splice(i, count, ...put)
  relevel(out, [...hs.slice(0, i + 1), ...put.slice(1).map(() => hs[i]), ...hs.slice(i + count)])
  return out
}

/** Swaps this far along the Road from the pointer still count as "here" (m). */
const STAMP_REACH = 40

export interface Stamp {
  pieces: Piece[]
  /** Index of the new roundabout. */
  at: number
  /** The Road after it had to move along to make room. */
  moved: boolean
}

/**
 * Stamp a roundabout on the Road near distance `s`. It covers exactly the ground of two straights or of a 90
 * degree bend, so near one of those it takes their place and nothing else moves. Anywhere else it goes in
 * between two pieces and the Road after it moves along. Returns null where it would run into other Road.
 */
export function stampRoundabout(data: PieceTrackData, layout: PieceLayout, width: number, s: number): Stamp | null {
  const { pieces } = data
  if (!pieces.length) return null
  const ps = layout.pieceS
  const spots: { i: number; count: number; t: Turn; d: number }[] = []
  pieces.forEach((p, i) => {
    if (p.k === 'bend90') spots.push({ i, count: 1, t: p.t ?? 'L', d: Math.abs((ps[i] + ps[i + 1]) / 2 - s) })
    else if (p.k === 'straight' && pieces[i + 1]?.k === 'straight') spots.push({ i, count: 2, t: 'S', d: Math.abs(ps[i + 1] - s) })
  })
  const near = spots.filter((x) => x.d <= STAMP_REACH).sort((a, b) => a.d - b.d)
  const joints = ps.map((at, i) => ({ i, count: 0, t: 'S' as Turn, d: Math.abs(at - s) })).sort((a, b) => a.d - b.d)
  const before = findOverlaps(layout, width).size
  for (const { i, count, t } of [...near, ...joints.slice(0, 2)]) {
    const under = pieces[Math.min(i, pieces.length - 1)]
    const mid = under.paint?.[under.paint.length >> 1] ?? under.surface
    const next = splice(pieces, i, count, [{ k: 'roundabout', t, ...(mid ? { surface: mid } : {}) }])
    const hit = findOverlaps(layoutPieces({ ...data, pieces: next }), width)
    if (!hit.has(i) && hit.size <= before) return { pieces: next, at: i, moved: count === 0 }
  }
  return null
}

/** Take roundabout `i` away again: two straights or a 90 degree bend cover the same ground. */
export function removeRoundabout(pieces: Piece[], i: number): Piece[] {
  const { t, surface } = pieces[i]
  const base = surface ? { surface } : {}
  return splice(pieces, i, 1, t === 'L' || t === 'R' ? [{ k: 'bend90', t, ...base }] : [{ k: 'straight', ...base }, { k: 'straight', ...base }])
}

/** Turn the whole Stage 45 degrees about its start line: the Road, its shaped ground, its Scenery and its Crowds. */
export function rotateStage(data: PieceTrackData): PieceTrackData {
  const c = Math.SQRT1_2
  const cm = (v: number) => Math.round(v * 100) / 100
  return {
    ...data,
    heading: (data.heading + 45) % 360,
    ...(data.ground ? { ground: { ...data.ground, turn: ((data.ground.turn ?? 0) + 45) % 360 } } : {}),
    ...(data.scenery ? { scenery: data.scenery.map((it) => ({ ...it, x: cm((it.x + it.z) * c), z: cm((it.z - it.x) * c), r: (it.r + 45) % 360 })) } : {}),
    ...(data.crowd ? { crowd: data.crowd.map((v, i, p) => cm((i % 2 ? v - p[i - 1] : v + p[i + 1]) * c)) } : {}),
  }
}
