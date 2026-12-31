import { describe, expect, it } from 'vitest'
import type { Mesh } from 'three'
import { assetById, CATALOGUE } from '../src/assets/catalogue'
import { plant, PLANT_GAP } from '../src/assets/planting'
import { buildScenery } from '../src/render/scenery'
import { CHUNKS_KNOWN_AHEAD, FreeRoamSession, MemoryDistanceStore } from '../src/sim/freeRoam'
import { obstaclesNear } from '../src/sim/obstacles'
import { Track, type TrackData } from '../src/sim/track'
import { CarState, placeCar, SIM_DT } from '../src/sim/vehicle'
import { listTracks, trackDataOf } from '../src/tracks/registry'

/** Metres from an item's edge to the Road's edge, at the nearest point. */
function gap(track: Track, x: number, z: number, radius: number): number {
  let d = Infinity
  for (let i = 0; i < track.n; i++) d = Math.min(d, Math.hypot(track.px[i] - x, track.pz[i] - z))
  return d - radius - track.width / 2
}

const straight = (surface: 'tarmac' | 'sand', extra: Partial<TrackData> = {}): TrackData => ({
  name: 'straight', width: 14, verge: 2, island: 50, closed: false,
  points: [{ x: 0, z: 0, e: 0, surface }, { x: 0, z: 600, e: 0 }], ...extra,
}) as TrackData

describe('AUTO SCENERY', () => {
  it.each(listTracks().map((t) => [t.name, t] as const))('%s gets rocks and trees beside the Road, never on it', (_, entry) => {
    const data = trackDataOf(entry)
    const track = new Track(data)
    const items = plant(track)
    expect(items.length).toBeGreaterThan(track.length / 40)
    // The planting checks every other sample, so allow it a few centimetres.
    for (const p of items) expect(gap(track, p.x, p.z, assetById(p.id)!.radius)).toBeGreaterThan(PLANT_GAP - 0.2)
    expect(plant(new Track(data))).toEqual(items)
  })

  it('suits the Surface', () => {
    const ids = (s: 'tarmac' | 'sand') => new Set(plant(new Track(straight(s))).map((p) => p.id))
    expect([...ids('sand')].every((id) => id === 'tree-dead' || id.endsWith('-red'))).toBe(true)
    expect([...ids('tarmac')].some((id) => id === 'tree-dead' || id.endsWith('-red'))).toBe(false)
  })

  it('stays off the Road all through Free Roam', () => {
    let planted = 0
    for (let seed = 1; seed <= 4; seed++) {
      const prev = new CarState()
      const curr = new CarState()
      const fr = new FreeRoamSession({ seed, prev, curr, store: new MemoryDistanceStore() })
      const done = new Set<number>()
      const items: { x: number; z: number; r: number }[] = []
      for (let hop = 0; hop < 12; hop++) {
        // The same rule main.ts draws chunks by.
        fr.chunks.forEach((c, k) => {
          if (done.has(c.id) || k + CHUNKS_KNOWN_AHEAD >= fr.chunks.length) return
          done.add(c.id)
          if (c.data.autoScenery) for (const p of plant(new Track(c.data), { road: fr.track, seed: c.id })) items.push({ x: p.x, z: p.z, r: assetById(p.id)!.radius })
        })
        expect(Math.min(...items.map((p) => gap(fr.track, p.x, p.z, p.r)))).toBeGreaterThan(0)
        let i = 0
        while (i < fr.track.n - 1 && fr.track.ps[i] < curr.trackS + 200) i++
        placeCar(curr, fr.track, i)
        fr.step({ throttle: 0, steer: 0, handbrake: false, brake: 0 }, SIM_DT)
      }
      planted += items.length
    }
    expect(planted).toBeGreaterThan(200)
  })
})

describe('finding obstacles near a car', () => {
  it('never misses one the car could touch', () => {
    const track = new Track(trackDataOf(listTracks()[0]))
    const { obstacles } = buildScenery(track)
    for (let i = 0; i < track.n; i += 7) {
      for (const side of [-30, -12, 0, 12, 30]) {
        const x = track.px[i] - track.tz[i] * side
        const z = track.pz[i] + track.tx[i] * side
        const touching = obstacles.filter((o) => Math.hypot(o.cx - x, o.cz - z) < o.r + 5)
        expect(obstaclesNear(obstacles, x, z)).toEqual(expect.arrayContaining(touching))
      }
    }
  })
})

describe('building Scenery', () => {
  it('places assets with their solid parts, and skips ones no longer in the catalogue', () => {
    const track = new Track(straight('tarmac'))
    const scenery = [{ m: 'mound1', x: 20, z: 100, r: 0 }, { m: 'rocks-red', x: 30, z: 200, r: 45 }]
    const { group, obstacles } = buildScenery(track, { scenery, autoScenery: false })
    expect(group.children).toHaveLength(1)
    expect(obstacles).toHaveLength(assetById('rocks-red')!.solids.length)
    for (const o of obstacles) expect(Math.hypot(o.cx - 30, o.cz - 200)).toBeLessThan(assetById('rocks-red')!.radius)
  })

  it('draws the mesh where the solid parts are', () => {
    const track = new Track(straight('tarmac'))
    const { group, obstacles } = buildScenery(track, { scenery: [{ m: 'stack-red', x: 30, z: 200, r: 70 }], autoScenery: false })
    const pos = (group.children[0] as Mesh).geometry.getAttribute('position')
    const near = (x: number, z: number) => Array.from({ length: pos.count }, (_, i) => Math.hypot(pos.getX(i) - x, pos.getZ(i) - z)).reduce((a, b) => Math.min(a, b))
    const o = obstacles[0]
    for (let i = 0; i < o.n; i++) expect(near(o.pts[i * 2], o.pts[i * 2 + 1])).toBeLessThan(0.01)
  })

  it('draws every catalogue asset', () => {
    const track = new Track(straight('tarmac'))
    const { group, swarm } = buildScenery(track, { scenery: CATALOGUE.map((e, i) => ({ m: e.id, x: 30, z: 20 + i * 20, r: 0 })), autoScenery: false })
    // Machines move, so they are drawn part by part; everything else is merged.
    expect(swarm!.swarm.patrols).toHaveLength(CATALOGUE.filter((e) => assetById(e.id)!.moves).length)
    const still = group.children.filter((m) => !(swarm!.meshes as unknown[]).includes(m))
    const corners = still.reduce((n, m) => n + (m as Mesh).geometry.getAttribute('position').count, 0)
    expect(corners).toBe(CATALOGUE.filter((e) => !assetById(e.id)!.moves).reduce((n, e) => n + assetById(e.id)!.shape.triangles * 3, 0))
  })
})
