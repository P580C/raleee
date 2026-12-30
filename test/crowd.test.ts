import { describe, expect, it } from 'vitest'
import { assetById, CATALOGUE } from '../src/assets/catalogue'
import { CrowdView } from '../src/render/crowdView'
import { buildScenery } from '../src/render/scenery'
import { Crowds, touches, type CrowdCar, type Spot } from '../src/sim/crowd'
import { parsePieces, piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { makeGroundSample, Track } from '../src/sim/track'
import { seeded } from '../src/assets/kit'
import { fingerprintOf, listTracks, trackDataOf } from '../src/tracks/registry'

// Heading 0 = +z: the Road runs up the z axis from the start line at the origin, 14 m wide.
const build = (src = 'S S S S S S') => new Track(piecesToTrackData({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces(src) } as PieceTrackData))
const group = (z: number, n = 10, seed = 5): Spot[] => {
  const r = seeded(seed)
  return Array.from({ length: n }, () => ({ x: (r() - 0.5) * 10, z: z + (r() - 0.5) * 6, turn: 0 }))
}
const car = (x: number, z: number, v: number, heading = 0): CrowdCar => ({ x, z, heading, vx: Math.sin(heading) * v, vz: Math.cos(heading) * v })
const go = (c: CrowdCar, dt: number) => {
  c.x += c.vx * dt
  c.z += c.vz * dt
}

describe('Crowds', () => {
  it('stand on the Road until the last second, then are off it as the car goes by', () => {
    for (const v of [15, 30, 50]) {
      const crowds = new Crowds(build(), [group(120)], seeded(1))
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
      const crowds = new Crowds(build(), [group(100, 12, run)], r)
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
    const crowds = new Crowds(build(), [group(120)], seeded(1))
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
    const crowds = new Crowds(t, [group(120)], seeded(3))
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
    const crowds = new Crowds(build(), [[{ x: 10, z: 100, turn: 0 }]], seeded(1))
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

describe('Crowds on a Stage', () => {
  it('are drawn as live people, never as Scenery to hit', () => {
    const t = build()
    const scenery = [{ m: 'crowd', x: 0, z: 100, r: 30 }, { m: 'crowd-small', x: 12, z: 50, r: 0 }]
    const { group: g, obstacles } = buildScenery(t, { scenery, autoScenery: false })
    expect(g.children).toHaveLength(0)
    expect(obstacles).toHaveLength(0)
    expect(CrowdView.of(t, scenery)!.crowds.people).toHaveLength(9 + 4)
    expect(CrowdView.of(t, [])).toBeNull()
  })

  it('stand where the editor draws them', () => {
    const t = build()
    for (const e of CATALOGUE.filter((c) => c.recipe === 'crowd')) {
      const view = CrowdView.of(t, [{ m: e.id, x: 0, z: 100, r: 40 }])!
      view.reset(1)
      const p = assetById(e.id)!.shape.positions
      const a = (40 * Math.PI) / 180
      for (const who of view.crowds.people) {
        let near = Infinity
        for (let i = 0; i < p.length; i += 3) near = Math.min(near, Math.hypot(p[i] * Math.cos(a) + p[i + 2] * Math.sin(a) - who.x, 100 - p[i] * Math.sin(a) + p[i + 2] * Math.cos(a) - who.z))
        expect(near).toBeLessThan(0.6)
      }
    }
  })

  it("don't change a Stage's records", () => {
    for (const builtIn of [true, false]) {
      const e = { ...listTracks()[1], builtIn }
      const scenery = [...(e.source.scenery ?? []), { m: 'crowd', x: 0, z: 0, r: 0 }]
      expect(fingerprintOf({ ...e, source: { ...e.source, scenery } as typeof e.source })).toBe(fingerprintOf(e))
    }
  })

  it('on the built-in Stages have somewhere to run to on both sides', () => {
    let seen = 0
    for (const e of listTracks()) {
      const data = trackDataOf(e)
      const t = new Track(data)
      t.obstacles = buildScenery(t, data).obstacles
      const view = CrowdView.of(t, data.scenery)
      if (!view) continue
      view.reset(1)
      for (const p of view.crowds.people as unknown as { onRoad: boolean; sides: (Spot | null)[] }[]) {
        seen++
        expect(p.onRoad).toBe(true)
        expect(p.sides.every(Boolean)).toBe(true)
      }
    }
    expect(seen).toBeGreaterThan(0)
  })
})
