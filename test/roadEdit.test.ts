import { describe, expect, it } from 'vitest'
import { layoutPieces, LEVEL, parsePieces, piecesToTrackData, type Piece, type PieceTrackData } from '../src/sim/pieces'
import { jointHeights, liftRoad, paintRoad, paintSlices } from '../src/sim/roadEdit'
import { makeGroundSample, Track } from '../src/sim/track'

const stage = (pieces: Piece[]): PieceTrackData => ({ format: 'pieces', name: 't', heading: 225, pieces })
const road = (src: string, surface: Piece['surface'] = 'tarmac') => parsePieces(src).map((p) => ({ ...p, surface: p.surface ?? surface }))

/** Surface weights on the centreline at distance s from the start line. */
function groundAt(pieces: Piece[], s: number) {
  const data = piecesToTrackData(stage(pieces))
  const t = new Track(data)
  const want = layoutPieces(stage(pieces)).pieceS[0] + s
  let i = 0
  while (t.ps[i] < want) i++
  const g = makeGroundSample()
  t.query(t.px[i], t.pz[i], i, g)
  return g
}

describe('painting the Road', () => {
  it('changes the Surface under the brush and nowhere else', () => {
    const p = road('S S S S')
    const L = layoutPieces(stage(p))
    const s0 = L.pieceS[0]
    expect(paintRoad(p, L, s0 + 24, s0 + 56, 'sand')).toBe(true)
    expect(groundAt(p, 10).wTarmac).toBeGreaterThan(0.9)
    expect(groundAt(p, 40).wSand).toBeGreaterThan(0.9)
    expect(groundAt(p, 70).wTarmac).toBeGreaterThan(0.9)
    expect(p[2].paint).toBeUndefined()
    expect(p[3]).toEqual({ k: 'straight', surface: 'tarmac' })
  })

  it('painting a whole piece one Surface leaves a plain piece', () => {
    const p = road('S L90 S')
    const L = layoutPieces(stage(p))
    paintRoad(p, L, L.pieceS[1] + 2, L.pieceS[1] + 20, 'dirt')
    expect(p[1].paint).toHaveLength(paintSlices(p[1]))
    paintRoad(p, L, L.pieceS[1], L.pieceS[2], 'dirt')
    expect(p.map((x) => [x.surface, x.paint])).toEqual([['tarmac', undefined], ['dirt', undefined], ['tarmac', undefined]])
    expect(paintRoad(p, L, L.pieceS[1], L.pieceS[2], 'dirt')).toBe(false)
  })

  it('paints a roundabout whole', () => {
    const p = road('S OS S')
    const L = layoutPieces(stage(p))
    paintRoad(p, L, L.pieceS[1] + 5, L.pieceS[1] + 10, 'sand')
    expect(p[1].surface).toBe('sand')
    expect(layoutPieces(stage(p)).junctions[0].surface).toBe('sand')
    expect(p[2].surface).toBe('tarmac')
  })

  it("doesn't move the Road or change its length", () => {
    const p = road('S R45 S L90 S')
    const before = layoutPieces(stage(p))
    paintRoad(p, before, before.pieceS[1], before.pieceS[3] + 9, 'dirt')
    const after = layoutPieces(stage(p))
    expect(after.pieceS).toEqual(before.pieceS)
    expect(after.piecePts).toEqual(before.piecePts)
  })
})

describe('lifting the Road', () => {
  const levels = (p: Piece[]) => jointHeights(p).map((h) => h / LEVEL)

  it('lifts a stretch with a one-level ramp per piece either side', () => {
    const p = road('S S S S S S S S')
    expect(liftRoad(p, 4, 0, 2)).toBe(2)
    expect(levels(p)).toEqual([0, 0, 0, 1, 2, 2, 1, 0, 0])
    expect(liftRoad(p, 4, 0, -2)).toBe(-2)
    expect(Math.max(...levels(p))).toBeLessThanOrEqual(1)
  })

  it('goes down into valleys and wider with a wider spread', () => {
    const p = road('S S S S S S S S')
    expect(liftRoad(p, 4, 1, -1)).toBe(-1)
    expect(levels(p)).toEqual([0, 0, 0, -1, -1, -1, -1, 0, 0])
  })

  it('never moves the start line, which limits the first pieces', () => {
    const p = road('S S S S')
    expect(liftRoad(p, 0, 0, 5)).toBe(1)
    expect(levels(p)).toEqual([0, 1, 0, 0, 0])
    const q = road('S S S S')
    expect(liftRoad(q, 2, 0, 9)).toBe(2)
    expect(levels(q)).toEqual([0, 1, 2, 2, 1])
  })

  it('keeps roundabouts level and the Road joined', () => {
    const p = road('S S OS S S S')
    expect(liftRoad(p, 3, 0, 2)).toBe(2)
    expect(p[2].rise).toBeUndefined()
    expect(levels(p)).toEqual([0, 1, 2, 2, 2, 1, 0])
    // Lifting the roundabout itself takes it up flat.
    const q = road('S OS S')
    expect(liftRoad(q, 1, 0, 1)).toBe(1)
    expect(levels(q)).toEqual([0, 1, 1, 0])
    // First on the Stage, there's no room for a ramp before it.
    const r = road('OS S S')
    expect(liftRoad(r, 0, 0, 1)).toBe(0)
    expect(r.every((x) => !x.rise)).toBe(true)
  })

  it('any mix of drags leaves ramps of at most one level from a fixed start', () => {
    const p = road('S L45 S S R90 S OL S RL S S LS S S')
    let seed = 5
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let k = 0; k < 300; k++) {
      liftRoad(p, rnd(p.length), rnd(4), rnd(9) - 4)
      expect(jointHeights(p)[0]).toBe(0)
      for (const x of p) {
        expect(Math.abs(x.rise ?? 0)).toBeLessThanOrEqual(LEVEL + 1e-6)
        if (x.k === 'roundabout') expect(x.rise).toBeUndefined()
      }
    }
  })
})
