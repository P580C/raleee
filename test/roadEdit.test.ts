import { describe, expect, it } from 'vitest'
import { findOverlaps, layoutPieces, LEVEL, parsePieces, piecesToTrackData, type Piece, type PieceTrackData } from '../src/sim/pieces'
import { jointHeights, liftRoad, paintRoad, paintSlices, removeRoundabout, stampRoundabout } from '../src/sim/roadEdit'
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

describe('stamping a roundabout', () => {
  const stamp = (p: Piece[], piece: number, f = 0.5) => {
    const L = layoutPieces(stage(p))
    return stampRoundabout(stage(p), L, 14, L.pieceS[piece] + (L.pieceS[piece + 1] - L.pieceS[piece]) * f)
  }
  const kinds = (p: Piece[]) => p.map((x) => x.k + (x.t ?? '')).join(' ')
  const end = (p: Piece[]) => layoutPieces(stage(p)).ends.at(-1)!

  it('takes the place of two straights or a 90 degree bend without moving the Road after it', () => {
    const p = road('S S S S R90 S S')
    const a = stamp(p, 1, 1)!
    expect(kinds(a.pieces)).toBe('straight roundaboutS straight bend90R straight straight')
    const b = stamp(p, 4)!
    expect(kinds(b.pieces)).toBe('straight straight straight straight roundaboutR straight straight')
    for (const r of [a, b]) {
      expect(r.moved).toBe(false)
      expect(Math.hypot(end(r.pieces).x - end(p).x, end(r.pieces).z - end(p).z)).toBeLessThan(1e-6)
      expect(end(r.pieces).deg).toBe(end(p).deg)
    }
    // The Stage it was given is left alone.
    expect(kinds(p)).toBe('straight straight straight straight bend90R straight straight')
  })

  it('goes in between pieces where neither is near, and the Road moves along', () => {
    const p = road('S L45 R45 L45 R45 L45 R45 S')
    const r = stamp(p, 3)!
    expect(r.moved).toBe(true)
    expect(r.pieces).toHaveLength(9)
    expect(r.pieces[r.at].k).toBe('roundabout')
    expect(findOverlaps(layoutPieces(stage(r.pieces)), 14).size).toBe(0)
  })

  it('is refused where it would run into other Road', () => {
    // Up, over and back down 36 m away: room for the Road, not for a ring and its side arms.
    const p = road('S S S S S S RS RS S S S S')
    expect(findOverlaps(layoutPieces(stage(p)), 14).size).toBe(0)
    expect(stamp(p, 3)).toBeNull()
  })

  it('stays level on a hill, and the Road gets back to its height', () => {
    const p = road('S S^ S^ S^ S S S Sv S S')
    const r = stamp(p, 2, 1)!
    const hs = jointHeights(r.pieces).map((h) => h / LEVEL)
    expect(r.pieces[r.at].rise).toBeUndefined()
    expect(hs[r.at + 1]).toBe(hs[r.at])
    expect(hs.at(-1)).toBe(2)
    r.pieces.forEach((x) => expect(Math.abs(x.rise ?? 0)).toBeLessThanOrEqual(LEVEL))
  })

  it('takes on the Surface under it, and comes off again', () => {
    const p = road('S S S S R90 S S', 'sand')
    const a = stamp(p, 1, 1)!
    expect(a.pieces[a.at].surface).toBe('sand')
    expect(removeRoundabout(a.pieces, a.at)).toEqual(p)
    const b = stamp(p, 4)!
    expect(removeRoundabout(b.pieces, b.at)).toEqual(p)
  })
})
