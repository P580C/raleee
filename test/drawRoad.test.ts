import { describe, expect, it } from 'vitest'
import { drawRoad } from '../src/sim/drawRoad'
import { findOverlaps, layoutPieces, LEVEL, parsePieces, type Piece, type PieceTrackData } from '../src/sim/pieces'

const WIDTH = 14
const stage = (pieces: Piece[]): PieceTrackData => ({ format: 'pieces', name: 't', heading: 225, pieces })

/** Draw `line` (x, z pairs) on from the end of `before`; returns the whole Stage laid out. */
function draw(line: number[], before: Piece[] = []) {
  const lay = layoutPieces(stage(before))
  const start = before.length ? lay.ends[before.length - 1] : lay.start
  const res = drawRoad(start, line, { surface: 'dirt', width: WIDTH, kept: [lay.leadPts, ...lay.piecePts] })
  const full = layoutPieces(stage([...before, ...res.pieces]))
  return { ...res, start, full, road: full.piecePts.slice(before.length).flat() }
}

/** Mean and worst distance from the Road's centreline to the drawn line. */
function offLine(road: number[], line: number[]) {
  let sum = 0
  let worst = 0
  for (let i = 0; i < road.length; i += 3) {
    let d = Infinity
    for (let k = 0; k < line.length; k += 2) d = Math.min(d, Math.hypot(line[k] - road[i], line[k + 1] - road[i + 1]))
    sum += d
    worst = Math.max(worst, d)
  }
  return { mean: sum / (road.length / 3), worst }
}

/** x, z pairs of the centreline of some pieces, thinned to every other point like a quick mouse. */
function trace(pieces: Piece[]): number[] {
  const out: number[] = []
  layoutPieces(stage(pieces)).piecePts.flat().forEach((v, i, a) => {
    if (i % 6 === 0) out.push(v, a[i + 1])
  })
  return out
}

/** A freehand-looking 800 m line up the screen from the start line. */
function curve(seed: number): number[] {
  let s = seed * 7919 + 1
  const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1
  const out: number[] = []
  let x = 0
  let z = 0
  let bend = 0
  let want = 0
  let h = 0
  for (let i = 0; i < 400; i++) {
    if (i % 25 === 0) want = rnd() / 28
    bend += (want - bend) * 0.15
    h += bend * 2 - h * 0.012
    x += 2 * Math.sin((225 * Math.PI) / 180 + h)
    z += 2 * Math.cos((225 * Math.PI) / 180 + h)
    out.push(x, z)
  }
  return out
}

describe('drawing the Road', () => {
  it('gives back the pieces of a line traced along them', () => {
    const src = parsePieces('S S R45 S S L90 S RL S LS S S')
    const { pieces, blocked } = draw(trace(src))
    expect(blocked).toBe(false)
    expect(pieces.map((p) => p.k + (p.t ?? ''))).toEqual(src.map((p) => p.k + (p.t ?? '')))
  })

  it('stays close to freehand lines and never overlaps itself', () => {
    let mean = 0
    const seeds = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12]
    for (const seed of seeds) {
      const line = curve(seed)
      const { full, road, blocked } = draw(line)
      expect(blocked).toBe(false)
      expect(findOverlaps(full, WIDTH).size).toBe(0)
      const off = offLine(road, line)
      expect(off.worst).toBeLessThan(15)
      mean += off.mean / seeds.length
      // It gets to the end of the line, give or take half a straight.
      const end = full.ends.at(-1)!
      expect(Math.hypot(end.x - line.at(-2)!, end.z - line.at(-1)!)).toBeLessThan(25)
    }
    expect(mean).toBeLessThan(4)
  })

  it('carries on from the Road before it, in the chosen Surface, all level', () => {
    const before = parsePieces('S S^ L45 S')
    const from = layoutPieces(stage(before)).ends[3]
    const line: number[] = []
    for (let d = 4; d <= 160; d += 4) line.push(from.x + Math.sin((from.deg * Math.PI) / 180) * d, from.z + Math.cos((from.deg * Math.PI) / 180) * d)
    const { pieces, full } = draw(line, before)
    expect(pieces.map((p) => p.k)).toEqual(Array(5).fill('straight'))
    expect(pieces.every((p) => p.surface === 'dirt' && !p.rise)).toBe(true)
    expect(full.ends.at(-1)!.e).toBeCloseTo(LEVEL)
  })

  it('stops short, and says so, where the line crosses itself', () => {
    // Up the screen, then a wide circle back through the first stretch.
    const line: number[] = []
    for (let d = 0; d <= 200; d += 4) line.push(-d * Math.SQRT1_2, -d * Math.SQRT1_2)
    const [x0, z0] = line.slice(-2)
    for (let a = 0.05; a < 6.2; a += 0.05) {
      const f = 80 * Math.sin(a)
      const r = 80 * (1 - Math.cos(a))
      line.push(x0 + (-f + r) * Math.SQRT1_2, z0 + (-f - r) * Math.SQRT1_2)
    }
    const { pieces, blocked, full } = draw(line)
    expect(blocked).toBe(true)
    expect(pieces.length).toBeGreaterThan(8)
    expect(findOverlaps(full, WIDTH).size).toBe(0)
  })

  it('stops short on freehand lines that cross themselves', () => {
    for (const seed of [6, 14]) {
      const { pieces, blocked, full } = draw(curve(seed))
      expect(blocked).toBe(true)
      expect(pieces.length).toBeGreaterThan(8)
      expect(findOverlaps(full, WIDTH).size).toBe(0)
    }
  })

  it('stops short of the Road it continues', () => {
    const before = parsePieces('S S S S S S L90 S S L90')
    const lay = layoutPieces(stage(before))
    const from = lay.ends.at(-1)!
    // Aim at the middle of the first straights.
    const line: number[] = []
    const tx = -80 * Math.SQRT1_2
    const tz = -80 * Math.SQRT1_2
    for (let f = 0.02; f <= 2; f += 0.02) line.push(from.x + (tx - from.x) * f, from.z + (tz - from.z) * f)
    const { blocked, full } = draw(line, before)
    expect(blocked).toBe(true)
    expect(findOverlaps(full, WIDTH).size).toBe(0)
  })

  it('ignores a stray dab, and gives the same pieces for the same line', () => {
    expect(draw([-3, -3, -6, -5]).pieces).toEqual([])
    expect(draw([]).pieces).toEqual([])
    expect(draw(curve(3)).pieces).toEqual(draw(curve(3)).pieces)
  })

  it('a Road crossing itself is an overlap however far apart the levels are', () => {
    const loop = 'S S S S L90 S L90 S L90 S S S S'
    expect(findOverlaps(layoutPieces(stage(parsePieces(loop))), WIDTH).size).toBeGreaterThan(0)
    const raised = 'S S S S L90 S^ L90 S^ L90 S^ S S S'
    expect(findOverlaps(layoutPieces(stage(parsePieces(raised))), WIDTH).size).toBeGreaterThan(0)
  })
})
