import type { Mesh } from 'three'
import { describe, expect, it } from 'vitest'
import { acrossRoad } from '../src/assets/onRoad'
import { buildGroundView } from '../src/render/groundView'
import { buildScenery } from '../src/render/scenery'
import { cellsUnder, LEVEL, shapeGround } from '../src/sim/ground'
import { parsePieces, piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { makeGroundSample, Track } from '../src/sim/track'
import { CarState, placeCar, SIM_DT, stepCar } from '../src/sim/vehicle'

const BRIDGES = ['bridge-stone', 'bridge-timber', 'tall-timber-bridge']
/** Highest a side may stand above the Road: its rail or wall, and a little for a slope. */
const SIDE_TOP: Record<string, number> = { 'tall-timber-bridge': 2.3 }
// Heading 0 = +z: the start line is at the origin and the Road runs up the z axis.
const stage = (src: string): PieceTrackData => ({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces(src) })
const build = (d: PieceTrackData) => new Track(piecesToTrackData(d))
/** A Stage with a valley `levels` deep across the Road at z = 64. */
const valley = (levels: number): Track => {
  let d = stage('S S S S')
  for (let k = 0; k < levels; k++) d = { ...d, ground: shapeGround(d.ground, build(d), cellsUnder(d.ground, 0, 64, 40), 'push') }
  return build(d)
}
const withBridge = (t: Track, m: string, x: number, z: number): Track => {
  t.obstacles = buildScenery(t, { scenery: [{ m, x, z, r: NaN }], autoScenery: false }).obstacles
  return t
}
const drive = (t: Track, set: (s: CarState) => void, secs: number, done = (_: CarState) => false) => {
  const s = new CarState()
  placeCar(s, t, t.startIdx)
  set(s)
  let hit = 0
  for (let k = 0; k < secs / SIM_DT && !done(s); k++) {
    stepCar(s, { throttle: 1, steer: 0, handbrake: false, brake: 0 }, t, SIM_DT)
    hit = Math.max(hit, s.hitImpact)
  }
  return { s, hit }
}

describe.each(BRIDGES)('%s', (m) => {
  it('lets a car across, and its sides keep one from falling off', () => {
    const t = withBridge(valley(2), m, 0, 64)
    const over = drive(t, (s) => void (s.vz = 20), 5)
    expect(over.hit).toBe(0)
    expect(over.s.z).toBeGreaterThan(90)
    const swerve = (s: CarState) => {
      s.z = 56
      s.trackIdx = -1
      s.heading = 0.7
      s.vz = 14
      s.vx = 12
    }
    const kept = drive(t, swerve, 0.8)
    expect(kept.hit).toBeGreaterThan(2)
    expect(kept.s.y).toBeGreaterThan(-0.5)
    const fell = drive(valley(2), swerve, 0.8)
    expect(fell.s.y).toBeLessThan(-0.5)
  })

  it('lets a car pass under it, between its supports', () => {
    const t = withBridge(valley(3), m, 0, 64)
    const floor = -3 * LEVEL
    const legs = t.obstacles.filter((o) => o.base <= floor + 0.01)
    expect(legs.length).toBeGreaterThan(2)
    const under = (z: number) =>
      drive(t, (s) => {
        s.x = -18
        s.z = z
        s.y = s.groundY = floor
        s.trackIdx = -1
        s.heading = Math.PI / 2
        s.vx = 14
        s.vz = 0
      }, 3, (s) => s.x > 11)
    const zs = [...new Set(legs.map((o) => Math.round(o.cz * 100) / 100))].sort((a, b) => a - b)
    const through = under((zs[1] + zs[2]) / 2)
    expect(through.hit).toBe(0)
    expect(through.s.x).toBeGreaterThan(11)
    expect(under(zs[1]).hit).toBeGreaterThan(2)
  })

  it('follows bends and slopes, always leaving the Road clear', () => {
    const g = makeGroundSample()
    for (const src of ['S R90 S', 'S LS S', 'S S^ S^ S', 'S OS S', 'S LL S']) {
      const t = build(stage(src))
      for (let i = t.startIdx; i < t.finishIdx; i += 9) {
        withBridge(t, m, t.px[i], t.pz[i])
        for (const o of t.obstacles) {
          if (o.top < o.base + 0.2) continue
          t.query(o.cx, o.cz, -1, g)
          if (o.top < g.height) continue // a support, under the Road
          expect(o.top - g.height).toBeLessThan(SIDE_TOP[m] ?? 1.6)
          for (let k = 0; k < o.n; k++) {
            t.query(o.pts[k * 2], o.pts[k * 2 + 1], g.idx, g)
            expect(g.offDist, `${src} at ${i}`).toBeGreaterThan(0.3)
          }
        }
      }
    }
  })

  it('stays wholly off a roundabout', () => {
    const t = build(stage('S S OS S S'))
    const j = t.junctions[0]
    const at = acrossRoad(t, j.x, j.z, NaN, Infinity, 32)!
    expect(Math.hypot(at.x - j.x, at.z - j.z)).toBeGreaterThanOrEqual(j.reach + 16)
  })
})

it('draws every bit of valley floor, whichever side of the start line it is on', () => {
  // The Road's slab once replaced the ground of one block (x 0 to 98, z -98 to 0).
  const d: PieceTrackData = { ...stage('S S S S'), heading: 180 }
  const ground = shapeGround(undefined, build(d), cellsUnder(undefined, 0, -64, 30), 'push')
  const t = build({ ...d, ground })
  let area = 0
  for (const m of buildGroundView(t)!.children as Mesh[]) {
    const p = m.geometry.getAttribute('position')
    for (let i = 0; i < p.count; i += 3) {
      const mid = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3
      if (mid < 8 || [0, 1, 2].some((k) => Math.abs(p.getY(i + k) + LEVEL) > 0.01)) continue
      const [ax, az, bx, bz] = [p.getX(i + 1) - p.getX(i), p.getZ(i + 1) - p.getZ(i), p.getX(i + 2) - p.getX(i), p.getZ(i + 2) - p.getZ(i)]
      area += Math.abs(ax * bz - az * bx) / 2
    }
  }
  expect(area).toBeGreaterThan(500)
})
