import { describe, expect, it } from 'vitest'
import { CrowdView } from '../src/render/crowdView'
import { buildScenery } from '../src/render/scenery'
import { Crowds, eraseCrowd, groupPeople, MOST_PEOPLE, paintCrowd, readCrowd, touches, type CrowdCar, type Spot } from '../src/sim/crowd'
import { parsePieces, piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { rotateStage } from '../src/sim/roadEdit'
import { makeGroundSample, Track } from '../src/sim/track'
import { seeded } from '../src/assets/kit'
import { fingerprintOf, listTracks, trackDataOf } from '../src/tracks/registry'

// Heading 0 = +z: the Road runs up the z axis from the start line at the origin, 14 m wide.
const build = (src = 'S S S S S S') => new Track(piecesToTrackData({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces(src) } as PieceTrackData))
const group = (z: number, n = 10, seed = 5): number[] => {
  const r = seeded(seed)
  return Array.from({ length: n }, () => [(r() - 0.5) * 10, z + (r() - 0.5) * 6]).flat()
}
const car = (x: number, z: number, v: number, heading = 0): CrowdCar => ({ x, z, heading, vx: Math.sin(heading) * v, vz: Math.cos(heading) * v })
const go = (c: CrowdCar, dt: number) => {
  c.x += c.vx * dt
  c.z += c.vz * dt
}

describe('Crowds', () => {
  it('stand on the Road until the last second, then are off it as the car goes by', () => {
    for (const v of [15, 30, 50]) {
      const crowds = new Crowds(build(), group(120), seeded(1))
      crowds.reset(1)
      const start = crowds.people.map((p) => ({ x: p.x, z: p.z }))
      const c = car(0, 0, v)
      while (c.z < 119) {
        go(c, 1 / 60)
        crowds.update(1 / 60, [c], c.x, c.z)
        if (c.z < 115 - v * 1.6) crowds.people.forEach((p, i) => expect(Math.hypot(p.x - start[i].x, p.z - start[i].z)).toBeLessThan(0.7))
      }
      // They ran: nobody is still in the driving line, and nobody needed the last-moment shove.
      for (const p of crowds.people) expect(Math.abs(p.x), `${v} m/s`).toBeGreaterThan(5)
    }
  })

  it('are never where a car is, whatever it does and however slow the phone', () => {
    const r = seeded(9)
    let hits = 0 // counted, as a million expects are slow
    for (let run = 0; run < 150; run++) {
      const crowds = new Crowds(build(), group(100, 12, run), r)
      crowds.reset(1)
      const cars = Array.from({ length: 1 + (run % 3) }, () => car((r() - 0.5) * 16, 20 + r() * 40, 5 + r() * 50, (r() - 0.5) * 0.5))
      const dt = [1 / 120, 1 / 60, 1 / 15, 0.25][run % 4]
      for (let t = 0; t < 8; t += dt) {
        for (const c of cars) {
          // Swerving, sliding sideways, turning back.
          c.heading += (r() - 0.5) * 4 * dt
          const v = Math.hypot(c.vx, c.vz)
          c.vx = Math.sin(c.heading + Math.sin(t) * 0.6) * v
          c.vz = Math.cos(c.heading + Math.sin(t) * 0.6) * v
          if (c.z > 130) c.heading = Math.PI
          if (c.z < 70) c.heading = 0
          go(c, dt)
        }
        crowds.update(dt, cars, 0, 100)
        for (const p of crowds.people) for (const c of cars) if (touches(p, c)) hits++
      }
      for (const p of crowds.people) expect(Number.isFinite(p.x + p.y + p.z + p.heading)).toBe(true)
    }
    expect(hits).toBe(0)
  })

  it('wander back once the cars have gone, but not into a parked one', () => {
    const crowds = new Crowds(build(), group(120), seeded(1))
    crowds.reset(1)
    const c = car(0, 0, 30)
    for (let t = 0; t < 20; t += 1 / 60) {
      go(c, 1 / 60)
      crowds.update(1 / 60, [c], 0, 120)
    }
    expect(crowds.people.filter((p) => Math.abs(p.x) < 7).length).toBe(10)
    const parked = car(0, 120, 0)
    for (let t = 0; t < 15; t += 1 / 60) crowds.update(1 / 60, [parked], 0, 120)
    for (const p of crowds.people) expect(Math.abs(p.x)).toBeGreaterThan(5)
  })

  it('are only sometimes on the Road: otherwise they stand beside it', () => {
    const g = makeGroundSample()
    const t = build()
    const crowds = new Crowds(t, group(120), seeded(3))
    let on = 0
    for (let k = 0; k < 200; k++) {
      crowds.reset()
      const spilled = crowds.people[0].onRoad
      if (spilled) on++
      for (const p of crowds.people) {
        t.query(p.x, p.z, -1, g)
        expect(p.onRoad).toBe(spilled)
        expect(g.offDist < 0.5).toBe(spilled)
      }
    }
    expect(on).toBeGreaterThan(100)
    expect(on).toBeLessThan(160)
  })

  it('beside the Road stay put as cars pass, and jump aside from one that comes at them', () => {
    const crowds = new Crowds(build(), [10, 100], seeded(1))
    const p = crowds.people[0]
    const by = car(0, 60, 30)
    for (let t = 0; t < 2; t += 1 / 60) {
      go(by, 1 / 60)
      crowds.update(1 / 60, [by], 0, 100)
      expect(p.x).toBeCloseTo(10, 6)
    }
    const at = car(10.5, 60, 30)
    while (at.z < 100) {
      go(at, 1 / 60)
      crowds.update(1 / 60, [at], 0, 100)
    }
    expect(Math.abs(p.x - 10.5)).toBeGreaterThan(2.6)
  })
})

describe('painting Crowds', () => {
  const near = (c: number[], x: number, z: number) => Array.from({ length: c.length / 2 }, (_, i) => Math.hypot(c[i * 2] - x, c[i * 2 + 1] - z))

  it('puts people under the brush, with room to stand, and nobody twice', () => {
    for (const r of [3, 6, 10]) {
      const c = paintCrowd([], 20, 50, r)
      expect(c.length / 2).toBeGreaterThan(r === 3 ? 1 : 10)
      expect(Math.max(...near(c, 20, 50))).toBeLessThanOrEqual(r)
      for (let i = 0; i < c.length; i += 2) expect(near(c, c[i], c[i + 1]).filter((d) => d < 1.5)).toHaveLength(1)
      expect(paintCrowd(c, 20, 50, r)).toBe(c)
    }
  })

  it('always gives a small dab at least one person', () => {
    for (let k = 0; k < 500; k++) expect(paintCrowd([], k * 7.3, k * -3.1, 3).length).toBeGreaterThan(0)
  })

  it('rubs out only who is under the brush', () => {
    const c = paintCrowd([], 0, 0, 10)
    const left = eraseCrowd(c, 5, 0, 4)
    expect(left.length).toBeLessThan(c.length)
    expect(near(left, 5, 0).every((d) => d > 4)).toBe(true)
    expect(near(c, 5, 0).filter((d) => d > 4)).toHaveLength(left.length / 2)
    expect(eraseCrowd(c, 100, 0, 4)).toBe(c)
  })

  it('stops at the most a Stage can hold', () => {
    let c: number[] = []
    for (let z = 0; z < 600; z += 5) c = paintCrowd(c, 0, z, 10)
    expect(c.length / 2).toBe(MOST_PEOPLE)
  })

  it('makes one Crowd of a dab and several of a long line, with everyone in one', () => {
    expect(groupPeople(paintCrowd([], 0, 0, 6))).toHaveLength(1)
    let c: number[] = []
    for (let z = 0; z < 200; z += 3) c = paintCrowd(c, 0, z, 3)
    const groups = groupPeople(c)
    expect(groups.length).toBeGreaterThan(4)
    expect(groups.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: c.length / 2 }, (_, i) => i))
  })

  it('turns with the Stage', () => {
    const d = (crowd: number[]) => ({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces('S S'), crowd }) as PieceTrackData
    let r = rotateStage(d([10, 0]))
    expect(r.crowd![0]).toBeCloseTo(7.07, 1)
    expect(r.crowd![1]).toBeCloseTo(-7.07, 1)
    for (let k = 0; k < 7; k++) r = rotateStage(r)
    expect(Math.hypot(r.crowd![0] - 10, r.crowd![1])).toBeLessThan(0.1)
  })

  it('reads pasted Crowds, and drops broken ones', () => {
    expect(readCrowd([1, 2])).toEqual([1, 2])
    for (const bad of [undefined, [], [1], [1, 'a'], [1, NaN], 'x', new Array(5000).fill(0)]) expect(readCrowd(bad)).toBeUndefined()
  })
})

describe('Crowds on a Stage', () => {
  it("don't change a Stage's records", () => {
    for (const builtIn of [true, false]) {
      const e = { ...listTracks()[1], builtIn }
      const { crowd: _, ...bare } = e.source
      expect(fingerprintOf({ ...e, source: { ...bare, crowd: [1, 2] } as typeof e.source })).toBe(fingerprintOf({ ...e, source: bare as typeof e.source }))
    }
  })

  it('on the built-in Stages stand on the Road, with somewhere to run to on both sides', () => {
    let seen = 0
    for (const e of listTracks()) {
      const data = trackDataOf(e)
      const t = new Track(data)
      t.obstacles = buildScenery(t, data).obstacles
      const view = CrowdView.of(t, data.crowd)
      if (!view) continue
      view.reset(1)
      for (const p of view.crowds.people as unknown as { onRoad: boolean; sides: (Spot | null)[] }[]) {
        seen++
        expect(p.onRoad).toBe(true)
        expect(p.sides.every(Boolean)).toBe(true)
      }
    }
    expect(seen).toBeGreaterThan(15)
  })
})
