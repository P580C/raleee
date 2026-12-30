import { describe, expect, it } from 'vitest'
import type { Mesh } from 'three'
import { acrossRoad, ON_ROAD } from '../src/assets/onRoad'
import { buildScenery } from '../src/render/scenery'
import { cellsUnder, LEVEL, shapeGround } from '../src/sim/ground'
import { parsePieces, piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { makeGroundSample, Track, type SceneryItem } from '../src/sim/track'
import { CarState, placeCar, SIM_DT, stepCar } from '../src/sim/vehicle'
import { fingerprintOf, listTracks, trackDataOf } from '../src/tracks/registry'

// Heading 0 = +z: the start line is at the origin and the Road runs up the z axis.
const stage = (src: string): PieceTrackData => ({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces(src) })
const build = (d: PieceTrackData) => new Track(piecesToTrackData(d))
const gateAt = (x: number, z: number, r = NaN): SceneryItem => ({ m: 'gate-banner', x, z, r })
const scene = (t: Track, item: SceneryItem) => buildScenery(t, { scenery: [item], autoScenery: false })
/** Drive straight up the z axis, `x` off the middle, and give back the car. */
const drive = (t: Track, x: number, secs: number) => {
  const s = new CarState()
  placeCar(s, t, t.startIdx)
  s.x = x
  s.vz = 20
  let hit = 0
  for (let k = 0; k < secs / SIM_DT; k++) {
    stepCar(s, { throttle: 1, steer: 0, handbrake: false, brake: 0 }, t, SIM_DT)
    hit = Math.max(hit, s.hitImpact)
  }
  return { s, hit }
}

describe('gates', () => {
  it('stand square across the Road, facing the cars coming, on every built-in Stage', () => {
    const g = makeGroundSample()
    for (const entry of listTracks()) {
      const t = new Track(trackDataOf(entry))
      for (let i = t.startIdx; i < t.finishIdx; i += 7) {
        const at = acrossRoad(t, t.px[i] + 3, t.pz[i] - 2, NaN)!
        t.query(at.x, at.z, -1, g)
        expect(Math.abs(g.lateral)).toBeLessThan(0.05)
        expect(at.y).toBeCloseTo(g.height, 1)
        // The front faces back down the Road.
        const a = (at.r * Math.PI) / 180
        expect(Math.sin(a) * t.tx[g.idx] + Math.cos(a) * t.tz[g.idx]).toBeLessThan(-0.97)
        // Asking again changes nothing, and turned round it stays turned round.
        const again = acrossRoad(t, at.x, at.z, at.r)!
        expect(Math.hypot(again.x - at.x, again.z - at.z)).toBeLessThan(0.05)
        expect(Math.cos(((acrossRoad(t, at.x, at.z, at.r + 180)!.r - at.r) * Math.PI) / 180)).toBeCloseTo(-1, 3)
      }
    }
  })

  it('go right over the start and finish lines when dropped near one', () => {
    const t = build(stage('S S S'))
    expect(acrossRoad(t, 2, 3, NaN)!.z).toBeCloseTo(t.pz[t.startIdx], 6)
    expect(acrossRoad(t, 2, t.pz[t.finishIdx] - 4, NaN)!.z).toBeCloseTo(t.pz[t.finishIdx], 6)
    expect(acrossRoad(t, 2, 40.4, NaN)!.z).toBeCloseTo(40.4, 3)
  })

  it('stay off roundabouts', () => {
    const t = build(stage('S OS S'))
    expect(t.junctions).toHaveLength(1)
    const j = t.junctions[0]
    const at = acrossRoad(t, j.x + 5, j.z + 3, NaN)!
    expect(Math.hypot(at.x - j.x, at.z - j.z)).toBeGreaterThanOrEqual(j.reach)
  })

  it('let a car through and stop one that hits a leg', () => {
    const t = build(stage('S S S S'))
    t.obstacles = scene(t, gateAt(0, 60)).obstacles
    expect(t.obstacles).toHaveLength(2)
    for (const x of [0, 5.5, -5.5]) {
      const { s, hit } = drive(t, x, 3)
      expect(hit).toBe(0)
      expect(s.z).toBeGreaterThan(75)
    }
    const { s, hit } = drive(t, 10.5, 3)
    expect(hit).toBeGreaterThan(5)
    t.obstacles = []
    expect(s.z).toBeLessThan(drive(t, 10.5, 3).s.z - 4)
  })

  it('stay on the Road if it moves a little, and stay put if it goes', () => {
    const t = build(stage('S S S'))
    const middle = (it: SceneryItem) => {
      const [a, b] = scene(t, it).obstacles
      return [(a.cx + b.cx) / 2, (a.cz + b.cz) / 2]
    }
    expect(middle(gateAt(ON_ROAD - 2, 50, 150))[0]).toBeCloseTo(0, 6)
    expect(middle(gateAt(ON_ROAD + 10, 50, 150))[0]).toBeCloseTo(ON_ROAD + 10, 6)
  })

  it('reach down to the floor where the Road crosses a valley', () => {
    let d = stage('S S S S')
    for (let k = 0; k < 2; k++) d = { ...d, ground: shapeGround(d.ground, build(d), cellsUnder(d.ground, 0, 64, 25), 'push') }
    const low = (data: PieceTrackData) => {
      const p = (scene(build(data), gateAt(0, 64)).group.children[0] as Mesh).geometry.getAttribute('position')
      let y = Infinity
      for (let i = 0; i < p.count; i++) y = Math.min(y, p.getY(i))
      return y
    }
    expect(low(stage('S S S S'))).toBeCloseTo(-0.5, 3)
    expect(low(d)).toBeCloseTo(-2 * LEVEL - 0.5, 3)
  })

  it('mark the start and finish of every built-in Stage, and keep the records set before they did', () => {
    // Fingerprints of the Stages as they were without gates.
    const before: Record<string, string> = { valley: '3efd6e1e', sprint: '057ec7d8', classic: '923cde40' }
    const entries = listTracks().filter((e) => e.builtIn)
    expect(entries.map((e) => e.id).sort()).toEqual(Object.keys(before).sort())
    for (const e of entries) {
      const t = new Track(trackDataOf(e))
      const { scenery } = e.source
      expect(scenery!.map((it) => it.m).filter((m) => !m.startsWith('crowd'))).toEqual(['gate-start', 'gate-finish'])
      for (const [k, i] of [t.startIdx, t.finishIdx].entries()) {
        const { x, z, r } = scenery![k]
        expect(Math.hypot(x - t.px[i], z - t.pz[i])).toBeLessThan(0.05)
        expect(Math.cos(((acrossRoad(t, x, z, r)!.r - r) * Math.PI) / 180)).toBeGreaterThan(0.99)
      }
      expect(fingerprintOf(e)).toBe(before[e.id])
      const more = { ...e, source: { ...e.source, scenery: [...scenery!, { m: 'rocks-red', x: 0, z: 0, r: 0 }] } }
      expect(fingerprintOf(more as typeof e)).not.toBe(before[e.id])
    }
  })
})
