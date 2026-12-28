import { describe, expect, it } from 'vitest'
import { cellShape, cellsUnder, GROUND_CELL, groundHeight, LEVEL, readGround, ROCK_GAP, shapeGround, siteX, siteZ, type GroundData, type GroundOp } from '../src/sim/ground'
import { CarRun, StageCourse } from '../src/sim/carRun'
import { layoutPieces, parsePieces, piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { liftRoad, rotateStage } from '../src/sim/roadEdit'
import { stageFingerprint } from '../src/sim/timeTrial'
import { makeGroundSample, Track } from '../src/sim/track'
import { CarState, placeCar, SIM_DT, stepCar, type Controls } from '../src/sim/vehicle'

// Heading 0 = +z: the start line is at the origin and the Road runs up the z axis. Right of travel is -x.
const stage = (src: string): PieceTrackData => ({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces(src) })
const build = (d: PieceTrackData) => new Track(piecesToTrackData(d))
const brush = (d: PieceTrackData, op: GroundOp, x: number, z: number, r: number, times = 1): PieceTrackData => {
  let out = d
  for (let k = 0; k < times; k++) {
    const ground = shapeGround(out.ground, build(out), cellsUnder(out.ground, x, z, r), op)
    out = { ...out, ground }
  }
  return out
}
const g = makeGroundSample()
const at = (t: Track, x: number, z: number) => groundHeight(t, x, z, g)
const go: Controls = { throttle: 1, steer: 0, handbrake: false, brake: 0 }
const coast: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }
/** A car at (x, z) facing `heading` at `speed`. */
const car = (t: Track, x: number, z: number, heading: number, speed: number): CarState => {
  const s = new CarState()
  placeCar(s, t, t.startIdx)
  s.x = x
  s.z = z
  s.heading = heading
  s.vx = Math.sin(heading) * speed
  s.vz = Math.cos(heading) * speed
  s.trackIdx = -1
  s.y = s.groundY = at(t, x, z)
  return s
}
const drive = (t: Track, s: CarState, c: Controls, secs: number, each?: () => void) => {
  for (let k = 0; k < secs / SIM_DT; k++) {
    stepCar(s, c, t, SIM_DT)
    each?.()
  }
}

describe('ground cells', () => {
  it('tile the ground: each point is inside the cell whose point is nearest, and neighbours share edges', () => {
    let area = 0
    for (let j = 0; j < 30; j++) {
      for (let i = 0; i < 30; i++) {
        const { pts, nb } = cellShape(i, j)
        for (let k = 0; k < nb.length; k++) {
          const m = (k + 1) % nb.length
          area += (pts[k * 2] * pts[m * 2 + 1] - pts[m * 2] * pts[k * 2 + 1]) / 2
          const [di, dj] = nb[k]
          expect(di || dj).toBeTruthy()
          expect(cellShape(i + di, j + dj).nb.some(([a, b]) => a === -di && b === -dj)).toBe(true)
          // A corner is as far from this cell's point as from the neighbour's.
          const d = (a: number, b: number) => Math.hypot(siteX(a, b) - pts[k * 2], siteZ(a, b) - pts[k * 2 + 1])
          expect(d(i, j)).toBeCloseTo(d(i + di, j + dj), 6)
        }
      }
    }
    expect(area / 900).toBeGreaterThan(GROUND_CELL ** 2 * 0.97)
    expect(area / 900).toBeLessThan(GROUND_CELL ** 2 * 1.03)
  })
})

describe('shaping the ground', () => {
  const flat = stage('S S S S S S')

  it('lifts and pushes one level a stroke, and flattens', () => {
    let d = brush(flat, 'lift', 30, 60, 12)
    expect(at(build(d), 30, 60)).toBe(LEVEL)
    d = brush(d, 'lift', 30, 60, 6)
    expect(at(build(d), 30, 60)).toBe(2 * LEVEL)
    expect(at(build(d), 30, 70)).toBe(LEVEL)
    expect(at(build(d), 30, 90)).toBe(0)
    d = brush(d, 'flatten', 30, 60, 6)
    expect(at(build(d), 30, 60)).toBe(0)
    expect(at(build(d), 30, 70)).toBe(LEVEL)
    d = brush(flat, 'push', 30, 60, 12, 2)
    expect(at(build(d), 30, 60)).toBe(-2 * LEVEL)
  })

  it('a push takes back a lift and leaves nothing stored', () => {
    const d = brush(brush(flat, 'lift', 30, 60, 12), 'push', 30, 60, 12)
    expect(d.ground).toBeUndefined()
  })

  it('never moves the Road, and keeps rock off it', () => {
    const d = brush(flat, 'lift', 0, 60, 25, 3)
    const t = build(d)
    const was = build(flat)
    expect(Array.from(t.pe)).toEqual(Array.from(was.pe))
    const edge = t.width / 2 + ROCK_GAP - 0.05
    for (let z = 30; z < 90; z += 0.5) for (const x of [-edge, 0, edge]) expect(at(t, x, z)).toBe(0)
    expect(at(t, 18, 60)).toBe(3 * LEVEL)
  })

  it('pushes a valley under the Road, which stays up', () => {
    const t = build(brush(flat, 'push', 0, 90, 30, 2))
    expect(at(t, 0, 90)).toBe(0)
    expect(t.ground!.heightAt(0, 90)).toBe(-2 * LEVEL)
    expect(at(t, 12, 90)).toBe(-2 * LEVEL)
    // Lifting the floor brings it back until it meets the Road.
    const d = brush(brush(flat, 'push', 0, 90, 30, 2), 'lift', 0, 90, 30, 2)
    expect(d.ground).toBeUndefined()
  })

  it('a later Road edit cuts its own way through a hill, and moving the Road back restores it', () => {
    const hill = brush(flat, 'lift', 45, 100, 25, 2)
    const moved = { ...hill, pieces: parsePieces('S R90 S S S') }
    const bend = { ...hill, pieces: parsePieces('S S L90 S S S') }
    for (const d of [moved, bend]) {
      const t = build(d)
      for (let i = t.startIdx; i < t.n; i += 2) {
        for (const side of [-1, 0, 1]) {
          const lat = side * (t.width / 2 + ROCK_GAP - 0.1)
          expect(at(t, t.px[i] - t.tz[i] * lat, t.pz[i] + t.tx[i] * lat)).toBeCloseTo(t.pe[i], 1)
        }
      }
      expect(d.ground).toEqual(hill.ground)
    }
    expect(at(build({ ...moved, pieces: flat.pieces }), 45, 100)).toBe(2 * LEVEL)
  })

  it('leaves the ground alone when the Road is raised, and lifts from what is there', () => {
    const hill = brush(flat, 'lift', 35, 90, 10)
    const pieces = structuredClone(hill.pieces)
    liftRoad(pieces, 3, 1, 1)
    const t = build({ ...hill, pieces })
    expect(at(t, 35, 100)).toBe(LEVEL)
    expect(at(build(brush({ ...hill, pieces }, 'lift', 35, 90, 10)), 35, 95)).toBe(2 * LEVEL)
  })

  it('keeps clear of a roundabout', () => {
    const t = build(brush(stage('S S OS S S'), 'push', 0, 96, 50))
    for (let a = 0; a < 6.3; a += 0.3) for (const r of [2, 12, 20, 27, 32]) expect(at(t, Math.sin(a) * r, 96 + Math.cos(a) * r)).toBe(0)
  })

  it('ROTATE STAGE turns the ground and Scenery with the Road', () => {
    const d = { ...brush(brush(flat, 'lift', 30, 60, 14, 2), 'push', -30, 90, 14), scenery: [{ m: 'pine-tall', x: 30, z: 60, r: 0 }] }
    const t = build(d)
    let r = d as PieceTrackData
    for (let k = 1; k <= 8; k++) {
      r = rotateStage(r)
      const a = (k * Math.PI) / 4
      const tr = build(r)
      const turn = (x: number, z: number): [number, number] => [x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)]
      for (let x = -45; x <= 45; x += 7.3) for (let z = 40; z <= 110; z += 7.7) expect(at(tr, ...turn(x, z))).toBeCloseTo(at(t, x, z), 6)
      const [x, z] = turn(30, 60)
      expect(Math.hypot(r.scenery![0].x - x, r.scenery![0].z - z)).toBeLessThan(0.05)
    }
    expect(r.ground!.cells).toEqual(d.ground!.cells)
  })

  it('a Stage without shaped ground is untouched', () => {
    const t = piecesToTrackData(flat)
    expect(new Track(t).ground).toBeNull()
    const d = brush(brush(flat, 'lift', 30, 60, 12), 'flatten', 30, 60, 20)
    expect(stageFingerprint(d)).toBe(stageFingerprint(flat))
    expect(stageFingerprint(brush(flat, 'lift', 30, 60, 12))).not.toBe(stageFingerprint(flat))
  })

  it('reads pasted ground and drops nonsense', () => {
    const good: GroundData = { turn: 45, cells: [[3, 4, 2, 1]] }
    expect(readGround(good)).toEqual(good)
    expect(readGround({ cells: [[3, 4, 2, 1], [1, 2, 1e9, 1], [1, 2, 3, 99], 'x', [1.5, 0, 1, 1]] })).toEqual({ cells: [[3, 4, 2, 1]] })
    expect(readGround({ cells: [] })).toBeUndefined()
    expect(readGround(null)).toBeUndefined()
  })
})

describe('sloping rock sides', () => {
  const d = brush(brush(brush(stage('S S S S S S S S S S'), 'lift', 50, 160, 40, 2), 'lift', 55, 160, 20, 2), 'push', -45, 160, 40, 3)
  const t = build(d)

  it('some lean and some stand straight; cells that meet at a corner agree where it is', () => {
    let sheer = 0
    let sloped = 0
    const seen = new Map<string, string>()
    t.ground!.forEach((i, j, level) => {
      const { pts, nb } = cellShape(i, j)
      const p: number[] = []
      for (let k = 0; k < nb.length; k++) {
        const c = t.ground!.corner(i, j, k)
        const m = c.h.indexOf(level * LEVEL)
        p.push(c.x[m], c.z[m])
        const at = `${pts[k * 2].toFixed(4)} ${pts[k * 2 + 1].toFixed(4)}`
        const is = [...c.h, ...c.x, ...c.z].map((v) => v.toFixed(3)).join()
        expect(seen.get(at) ?? is).toBe(is)
        seen.set(at, is)
        if (c.h.length < 2) continue
        const moved = Math.hypot(c.x[0] - c.x.at(-1)!, c.z[0] - c.z.at(-1)!)
        if (moved < 0.2) sheer++
        else if (moved > 0.8) sloped++
      }
      // The flat part never folds over itself: every side still turns the same way round the cell's point.
      const [x, z] = [siteX(i, j), siteZ(i, j)]
      for (let k = 0; k < nb.length; k++) {
        const m = (k + 1) % nb.length
        expect((p[k * 2] - x) * (p[m * 2 + 1] - z) - (p[m * 2] - x) * (p[k * 2 + 1] - z)).toBeGreaterThan(-1e-6)
      }
    })
    expect(sheer).toBeGreaterThan(20)
    expect(sloped).toBeGreaterThan(20)
  })

  it('no car climbs a slope, up a hill or out of a valley', () => {
    for (let z = 125; z <= 195; z += 4) {
      const up = car(t, 0, z, Math.PI / 2, 14)
      drive(t, up, go, 3, () => expect(up.y).toBeLessThan(0.3))
      const floor = car(t, -28, z, -Math.PI / 4, 0)
      expect(floor.y).toBeCloseTo(-3 * LEVEL, 3)
      drive(t, floor, go, 4, () => expect(floor.y).toBeLessThan(-3 * LEVEL + 1.3))
    }
  })

  it('a car driven slowly off a sloping edge comes down it', () => {
    for (let z = 140; z <= 180; z += 4) {
      const s = car(t, 40, z, -Math.PI / 2, 9)
      expect(s.y).toBeGreaterThan(4)
      let y = s.y
      drive(t, s, { ...go, throttle: 0.4 }, 4, () => {
        // Never thrown up, nor lifted by more than a kerb where two slopes meet.
        expect(s.vy).toBeLessThan(0.5)
        expect(s.y).toBeLessThan(y + 0.6)
        y = s.y
      })
      expect(s.y).toBeLessThan(0.1)
      expect(Number.isFinite(s.x + s.z + s.yawRate)).toBe(true)
    }
  })
})

describe('driving on shaped ground', () => {
  const long = stage('S S S S S S S S S S S S')

  it('a rock side stops the car and reports the impact', () => {
    const t = build(brush(long, 'lift', 35, 100, 14))
    const s = car(t, 0, 100, Math.PI / 2, 14)
    let high = -Infinity
    drive(t, s, go, 3, () => (high = Math.max(high, s.y)))
    expect(s.hitImpact).toBeGreaterThan(6)
    expect(t.ground!.heightAt(s.x, s.z)).toBeNull()
    expect(high).toBeLessThan(0.3)
  })

  it('a car sliding along a rock side never gets inside it', () => {
    const t = build(brush(brush(long, 'lift', 32, 80, 16, 2), 'lift', 32, 110, 16, 2))
    for (let a = 0.1; a < 1.5; a += 0.12) {
      const s = car(t, 0, 50, a, 30)
      drive(t, s, { ...go, steer: -0.2 }, 3, () => {
        const top = t.ground!.heightAt(s.x, s.z)
        if (top !== null) expect(s.y).toBeGreaterThan(top - 1)
      })
    }
  })

  it('a car driven off the edge falls to the step below and lands', () => {
    const t = build(brush(long, 'push', 26, 100, 22, 2))
    const s = car(t, 0, 100, Math.PI / 2, 12)
    let air = 0
    drive(t, s, coast, 1.6, () => (air = Math.max(air, s.airTime)))
    expect(air).toBeGreaterThan(0.3)
    expect(s.grounded).toBe(true)
    expect(s.y).toBeCloseTo(-2 * LEVEL, 3)
    // sqrt(2 g h) from 5 m up, and no more than that.
    expect(s.landImpact).toBeGreaterThan(10)
    expect(s.landImpact).toBeLessThan(16)
    expect(s.hitImpact).toBeLessThan(13)
  })

  it('a car on a Road above a valley stays on it, exactly as on flat ground', () => {
    const t = build(brush(long, 'push', 0, 150, 40, 3))
    const plain = build(long)
    expect(t.ground!.heightAt(0, 150)).toBe(-3 * LEVEL)
    const a = car(t, 0, 20, 0, 30)
    const b = car(plain, 0, 20, 0, 30)
    drive(t, a, go, 5)
    drive(plain, b, go, 5)
    expect([a.x, a.y, a.z, a.speed]).toEqual([b.x, b.y, b.z, b.speed])
  })

  it('a car stuck down in a valley is put back on the Road', () => {
    const t = build(brush(long, 'push', 0, 150, 40, 3))
    const s = car(t, 14, 150, 0, 0)
    expect(s.y).toBe(-3 * LEVEL)
    const run = new CarRun(new StageCourse(t))
    run.start()
    let when = 0
    for (let k = 0; k < 8 / SIM_DT && !when; k++) {
      const c = { ...go, throttle: 0.2, steer: 1 }
      stepCar(s, c, t, SIM_DT)
      if (run.step(s, c, SIM_DT) === 'reset') when = k * SIM_DT
    }
    expect(when).toBeGreaterThan(1)
    expect(when).toBeLessThan(5)
    expect(run.splits.length).toBe(0)
  })

  it('passing under the Road is not being on it', () => {
    const t = build(brush(long, 'push', 0, 150, 40, 3))
    const s = car(t, 14, 150, -Math.PI / 2, 15)
    drive(t, s, go, 0.8)
    expect(Math.abs(s.x)).toBeLessThan(8)
    expect(s.y).toBeCloseTo(-3 * LEVEL, 3)
    expect(s.offTrack).toBe(true)
  })

  it('a heavily shaped long Stage is quick to build and to drive on', () => {
    let d = stage(Array(60).fill('S').join(' '))
    const L = layoutPieces(d)
    const cells = new Set<number>()
    for (let s = 0; s < 1900; s += 20) for (const x of [-30, 30]) for (const c of cellsUnder(undefined, x, s, 20)) cells.add(c)
    d = { ...d, ground: shapeGround(undefined, build(d), cells, 'lift') }
    expect(cells.size).toBeGreaterThan(2500)
    expect(JSON.stringify(d.ground).length).toBeLessThan(60000)
    const t0 = performance.now()
    const t = build(d)
    const t1 = performance.now()
    const s = car(t, 0, 20, 0, 30)
    drive(t, s, go, 20)
    expect(t1 - t0).toBeLessThan(1500)
  })
})
