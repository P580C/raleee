import { describe, expect, it } from 'vitest'
import stage1 from '../src/tracks/stage1.json'
import { convexHull, makeObstacle } from '../src/sim/obstacles'
import { makeGroundSample, Track, type SurfaceName, type TrackData } from '../src/sim/track'
import { CarState, placeCar, SIM_DT, stepCar, type Controls } from '../src/sim/vehicle'
import { tuning } from '../src/tuning'
import { stageFingerprint } from '../src/sim/timeTrial'
import { NIGHT_CHANCE, rollTime, rollWeather, weatherGrip } from '../src/sim/weather'
import { findOverlaps, layoutPieces, LEVEL, parsePieces, PIECES, ROUNDABOUT, piecesToTrackData, type Piece, type PieceTrackData } from '../src/sim/pieces'
import valley from '../src/tracks/valley.json'
import sprint from '../src/tracks/sprint.json'

function straight(surface: string, extra: Partial<TrackData> = {}): Track {
  return new Track({
    name: 'straight',
    width: 10,
    verge: 1.5,
    island: 18,
    closed: false,
    points: [
      { x: 0, z: 0, e: 0, surface: surface as SurfaceName },
      { x: 0, z: 400, e: 0 },
      { x: 0, z: 800, e: 0 },
      { x: 0, z: 1200, e: 0 },
      // Long enough that 25 s flat out never runs off the end (off the track now costs half your speed).
      { x: 0, z: 3200, e: 0 },
    ],
    ...extra,
  })
}

function run(track: Track, s: CarState, c: Controls, seconds: number, each?: (s: CarState) => void): void {
  const steps = Math.round(seconds / SIM_DT)
  for (let i = 0; i < steps; i++) {
    stepCar(s, c, track, SIM_DT)
    each?.(s)
  }
}

const go: Controls = { throttle: 1, steer: 0, handbrake: false, brake: 0 }
const coast: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }

describe('track', () => {
  it('builds the grey-box stage and answers ground queries', () => {
    const t = new Track(stage1 as TrackData)
    expect(t.closed).toBe(false)
    expect(t.length).toBeGreaterThan(1200)
    expect(t.length).toBeLessThan(2500)
    expect(t.finishS).toBeGreaterThan(t.ps[t.startIdx] + 1000)
    expect(t.finishS).toBeLessThan(t.length - 100)
    // The stage runs up the screen: screen-up on the ground is world (-x, -z).
    const up = (i: number) => -(t.px[i] + t.pz[i])
    expect(up(t.finishIdx)).toBeGreaterThan(up(t.startIdx) + 1000)
    const q = makeGroundSample()
    t.query(t.px[100], t.pz[100], -1, q)
    expect(Math.abs(q.lateral)).toBeLessThan(0.01)
    expect(q.onIsland).toBe(true)
    // 60 m to the side is off the island (50 m half-width)
    t.query(t.px[100] - t.tz[100] * 60, t.pz[100] + t.tx[100] * 60, q.idx, q)
    expect(q.onIsland).toBe(false)
  })
})

describe('vehicle', () => {
  it('accelerates briskly and respects top speed', () => {
    const t = straight('tarmac')
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 4)
    expect(s.speed).toBeGreaterThan(20)
    run(t, s, go, 20)
    expect(s.speed).toBeLessThan(tuning.topSpeed)
    expect(s.speed).toBeGreaterThan(tuning.topSpeed * 0.85)
  })

  it('leaving the track halves your speed, then holds you to half top speed', () => {
    const t = straight('tarmac', { island: 400 })
    const s = new CarState()
    placeCar(s, t, 200)
    // Flat out, pointing straight off the side of the road.
    s.heading = Math.PI / 2
    s.vx = 40
    s.vz = 0
    s.speed = 40
    let entry = 0
    let lowest = Infinity
    let lowAt = 0
    let time = 0
    run(t, s, go, 2.5, (c) => {
      time += SIM_DT
      if (c.offTrack && !entry) entry = Math.hypot(c.vx, c.vz)
      if (entry && c.speed < lowest) {
        lowest = c.speed
        lowAt = time
      }
    })
    expect(entry).toBeGreaterThan(30)
    expect(s.offTrack).toBe(true)
    // Down to half the speed it left the road at, within about a second.
    expect(lowest).toBeLessThan(entry * tuning.offroadSpeed + 0.5)
    expect(lowAt).toBeLessThan(1.5)
    // Keep going: it may build back up, but only to half top speed.
    run(t, s, go, 8)
    expect(s.speed).toBeLessThan(tuning.topSpeed * tuning.offroadSpeed + 0.5)
    expect(s.speed).toBeGreaterThan(tuning.topSpeed * tuning.offroadSpeed * 0.6)
  })

  it('only slows once the car is more than one car width off the road', () => {
    const t = straight('tarmac', { island: 400 })
    for (const [beyond, slowed] of [[2, false], [6, true]] as const) {
      const s = new CarState()
      placeCar(s, t, 200)
      s.x += t.width / 2 + beyond
      s.vz = 40
      s.vx = 0
      let lowest = Infinity
      run(t, s, go, 1, (c) => (lowest = Math.min(lowest, c.speed)))
      expect(s.offTrack).toBe(slowed)
      // Slowed: down to half of 40 m/s. Not slowed: barely loses anything.
      if (slowed) expect(lowest).toBeLessThan(20.5)
      else expect(lowest).toBeGreaterThan(30)
    }
  })

  it('dirt has a lower top speed than tarmac', () => {
    const a = new CarState()
    const b = new CarState()
    const ta = straight('tarmac')
    const tb = straight('dirt')
    placeCar(a, ta, 2)
    placeCar(b, tb, 2)
    run(ta, a, go, 25)
    run(tb, b, go, 25)
    expect(b.speed).toBeLessThan(a.speed * 0.92)
  })

  it('auto-brakes smoothly when throttle is released', () => {
    const t = straight('tarmac')
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 6)
    const v0 = s.speed
    run(t, s, coast, 2)
    expect(s.speed).toBeLessThan(v0 - 5)
    expect(s.speed).toBeGreaterThan(v0 - 15)
  })

  it('footbrake stops hard, harder on tarmac than dirt', () => {
    const brake: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 1 }
    const stopFrom = (surface: 'tarmac' | 'dirt' | 'sand') => {
      const t = straight(surface)
      const s = new CarState()
      placeCar(s, t, 2)
      run(t, s, go, 8)
      const v0 = s.speed
      const s0 = s.trackS
      let time = 0
      while (s.speed > 0.5 && time < 10) {
        stepCar(s, brake, t, SIM_DT)
        time += SIM_DT
      }
      return { v0, time, dist: s.trackS - s0, s }
    }
    const tar = stopFrom('tarmac')
    // Average deceleration of well over 1.5 g on tarmac, and no rolling backwards.
    expect(tar.v0 / tar.time).toBeGreaterThan(15)
    expect(tar.s.speed).toBeGreaterThanOrEqual(0)
    const dirt = stopFrom('dirt')
    expect(dirt.dist / dirt.v0 ** 2).toBeGreaterThan(tar.dist / tar.v0 ** 2)
  })

  it('brakes to a stop, then reverses slowly, and throttle drives forward again', () => {
    const t = straight('tarmac')
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 4)
    const brake: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 1 }
    let lampWhileStopping = 0
    run(t, s, brake, 1, (st) => (lampWhileStopping = Math.max(lampWhileStopping, st.brakeLamp)))
    expect(lampWhileStopping).toBe(1)
    run(t, s, brake, 5)
    expect(s.reversing).toBe(true)
    expect(s.brakeLamp).toBe(0)
    expect(s.forwardSpeed).toBeLessThan(-0.8 * tuning.reverseSpeed)
    expect(s.forwardSpeed).toBeGreaterThanOrEqual(-tuning.reverseSpeed)
    run(t, s, go, 3)
    expect(s.reversing).toBe(false)
    expect(s.forwardSpeed).toBeGreaterThan(5)
  })

  it('handbrake + steer starts a drift that is recoverable', () => {
    // Wide road so the car stays on tarmac while sliding.
    const t = straight('tarmac', { width: 80, island: 100 })
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 5)
    let maxSlip = 0
    run(t, s, { throttle: 1, steer: 1, handbrake: true, brake: 0 }, 0.5, (st) => (maxSlip = Math.max(maxSlip, Math.abs(st.slipAngle))))
    expect(maxSlip).toBeGreaterThan(0.25)
    // Lifting off ends the drift and the car straightens.
    run(t, s, { throttle: 0, steer: 0, handbrake: false, brake: 0 }, 2.5)
    expect(s.driftDir).toBe(0)
    expect(Math.abs(s.slipAngle)).toBeLessThan(0.1)
    expect(s.speed).toBeGreaterThan(8)
  })

  it('holds a long sweeping drift on throttle with a little steering, and centring unwinds it', () => {
    const t = straight('dirt', { width: 600, island: 800 })
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 4)
    run(t, s, { throttle: 1, steer: 1, handbrake: true, brake: 0 }, 0.3)
    const dir0 = Math.atan2(s.vx, s.vz)
    run(t, s, { throttle: 1, steer: 0.4, handbrake: false, brake: 0 }, 3)
    expect(s.driftDir).toBe(1)
    expect(Math.abs(s.slipAngle)).toBeGreaterThan(0.35)
    // The line keeps turning: a sweeping arc, not a straight slide.
    const turned = Math.abs(Math.atan2(Math.sin(Math.atan2(s.vx, s.vz) - dir0), Math.cos(Math.atan2(s.vx, s.vz) - dir0)))
    expect(turned).toBeGreaterThan(0.7)
    run(t, s, { throttle: 1, steer: 0, handbrake: false, brake: 0 }, 2.5)
    expect(s.driftDir).toBe(0)
    expect(Math.abs(s.slipAngle)).toBeLessThan(0.15)
  })

  it('scandi flick: a feint then a swing the other way starts a drift on tarmac; a twitch does not', () => {
    const t = straight('tarmac', { width: 600, island: 800 })
    const flick = (feint: number) => {
      const s = new CarState()
      placeCar(s, t, 2)
      run(t, s, go, 3)
      run(t, s, { throttle: 1, steer: -1, handbrake: false, brake: 0 }, feint)
      let drifted = false
      run(t, s, { throttle: 1, steer: 1, handbrake: false, brake: 0 }, 1, (st) => (drifted ||= st.driftDir === 1))
      return drifted
    }
    expect(flick(0.25)).toBe(true)
    expect(flick(0.06)).toBe(false)
  })

  it('full steering on tarmac grips rather than drifting', () => {
    const t = straight('tarmac', { width: 600, island: 800 })
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 4)
    run(t, s, { throttle: 1, steer: 1, handbrake: false, brake: 0 }, 2)
    expect(s.driftDir).toBe(0)
    expect(Math.abs(s.slipAngle)).toBeLessThan(0.25)
  })

  it('is deterministic', () => {
    const t = straight('dirt')
    const a = new CarState()
    const b = new CarState()
    placeCar(a, t, 2)
    placeCar(b, t, 2)
    const script = (i: number): Controls => ({ throttle: 1, steer: Math.sin(i * 0.01), handbrake: i % 300 < 40, brake: 0 })
    for (let i = 0; i < 1200; i++) {
      stepCar(a, script(i), t, SIM_DT)
      stepCar(b, script(i), t, SIM_DT)
    }
    expect(a.x).toBe(b.x)
    expect(a.z).toBe(b.z)
    expect(a.heading).toBe(b.heading)
  })

  it('launches off a kicker and lands', () => {
    const t = new Track({
      name: 'kicker',
      width: 10,
      verge: 1.5,
      island: 18,
      closed: false,
      points: [
        { x: 0, z: 0, e: 0, surface: 'tarmac' },
        { x: 0, z: 150, e: 0 },
        { x: 0, z: 162, e: 1.8 },
        { x: 0, z: 166, e: 0 },
        { x: 0, z: 400, e: 0 },
        { x: 0, z: 900, e: 0 },
      ],
    })
    const s = new CarState()
    placeCar(s, t, 2)
    let maxAir = 0
    let impact = 0
    run(t, s, go, 10, (st) => {
      maxAir = Math.max(maxAir, st.airTime)
      impact = Math.max(impact, st.landImpact)
    })
    expect(maxAir).toBeGreaterThan(0.3)
    expect(impact).toBeGreaterThan(1)
    expect(s.grounded).toBe(true)
  })

  it('falls when it leaves the island', () => {
    const t = straight('tarmac')
    const s = new CarState()
    placeCar(s, t, 20)
    s.heading = Math.PI / 2 // face sideways (+x)
    run(t, s, go, 3)
    expect(s.onIsland).toBe(false)
    expect(s.y).toBeLessThan(-1)
  })
})

describe('obstacles', () => {
  // A 10 x 10 m block (outline from a hull of a square's corners plus an inside point), 3 m tall.
  const block = convexHull([-5, -5, 5, -5, 5, 5, -5, 5, 0, 0])

  it('builds a counter-clockwise hull without inner points', () => {
    expect(block.length).toBe(8)
    let area = 0
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      area += block[i * 2] * block[j * 2 + 1] - block[j * 2] * block[i * 2 + 1]
    }
    expect(area).toBeGreaterThan(0)
  })

  it('stops a car driving straight into it, outside the outline', () => {
    const t = straight('tarmac', { width: 40, island: 60 })
    t.obstacles = [makeObstacle(block, 3, 0, 0, 60, 0)]
    const s = new CarState()
    placeCar(s, t, 2)
    let hit = 0
    run(t, s, go, 6, (st) => {
      hit = Math.max(hit, st.hitImpact)
      // The front circle never gets far inside the block (front face at z = 55).
      expect(st.z + tuning.carCircleOffset + tuning.carRadius).toBeLessThan(55.5)
    })
    expect(hit).toBeGreaterThan(5)
  })

  it('deflects and spins the car on a glancing hit', () => {
    const t = straight('tarmac', { width: 40, island: 60 })
    // Block offset to the car's right so only the right side of the nose clips it.
    t.obstacles = [makeObstacle(block, 3, -6, 0, 60, 0)]
    const s = new CarState()
    placeCar(s, t, 2)
    let maxYaw = 0
    run(t, s, go, 5, (st) => (maxYaw = Math.max(maxYaw, Math.abs(st.yawRate))))
    expect(maxYaw).toBeGreaterThan(1)
    expect(s.z).toBeGreaterThan(70) // carried on past it
    expect(s.x).toBeGreaterThan(2) // pushed away from the block (left of the road, +x)
  })

  it('passes over an obstacle while airborne above it', () => {
    const t = straight('tarmac', { width: 40, island: 60 })
    t.obstacles = [makeObstacle(block, 0.5, 0, 0, 20, 0)]
    const s = new CarState()
    placeCar(s, t, 2)
    s.vz = 25
    s.y = 3
    s.vy = 8
    s.grounded = false
    let hit = 0
    run(t, s, coast, 1.2, (st) => (hit = Math.max(hit, st.hitImpact)))
    expect(hit).toBe(0)
    expect(s.z).toBeGreaterThan(30)
  })
})

describe('track pieces', () => {
  const base = (pieces: Piece[], heading = 0): PieceTrackData => ({ format: 'pieces', name: 't', heading, pieces })

  it('four 90 degree bends of each size turn the heading right round and close the square', () => {
    for (const k of ['bend90', 'large90', 'small90'] as const) {
      const lay = layoutPieces(base([{ k, t: 'L' }, { k, t: 'L' }, { k, t: 'L' }, { k, t: 'L' }]))
      const end = lay.ends[3]
      expect(end.deg).toBe(0)
      expect(Math.hypot(end.x, end.z)).toBeLessThan(1e-6)
      // Quarter turn left from heading +z ends at (r, r): the car's left is +x.
      expect(lay.ends[0].x).toBeCloseTo(PIECES[k].radius, 6)
      expect(lay.ends[0].z).toBeCloseTo(PIECES[k].radius, 6)
    }
  })

  it('45 degree bends and straights keep exact headings and lengths', () => {
    const lay = layoutPieces(base([{ k: 'bend45', t: 'R' }, { k: 'straight' }, { k: 'bend45', t: 'R' }], 225))
    expect(lay.ends.map((e) => e.deg)).toEqual([180, 180, 135])
    expect(lay.pieceS[1] - lay.pieceS[0]).toBeCloseTo((40 * Math.PI) / 4, 6)
    expect(lay.pieceS[2] - lay.pieceS[1]).toBeCloseTo(32, 6)
  })

  it('becomes a sim track: start line at the first piece, finish after the last, ramps change height', () => {
    const data = base(parsePieces('S S^ gravel L90 S'), 225)
    const t = new Track(piecesToTrackData(data))
    expect(Math.hypot(t.px[t.startIdx], t.pz[t.startIdx])).toBeLessThan(1)
    const stage = 32 + 32 + (32 * Math.PI) / 2 + 32
    expect(t.finishS - t.ps[t.startIdx]).toBeCloseTo(stage, -0.5)
    expect(t.pe[t.finishIdx]).toBeCloseTo(LEVEL, 3)
    const g = makeGroundSample()
    // Middle of the bend is dirt (the old notation name 'gravel' still works).
    const lay = layoutPieces(data)
    const [x, z] = lay.piecePts[2].slice(Math.floor(lay.piecePts[2].length / 6) * 3)
    t.query(x, z, -1, g)
    expect(g.wDirt).toBeGreaterThan(0.9)
  })

  it('flags pieces that run into other road', () => {
    // A spiral of small bends with straights folds back over itself.
    const lay = layoutPieces(base(parsePieces('S RS RS S S RS RS S S S')))
    expect(findOverlaps(lay, 14).size).toBeGreaterThan(0)
    const clean = layoutPieces(base(parsePieces('S L90 S R90 S')))
    expect(findOverlaps(clean, 14).size).toBe(0)
  })

  it('built-in stages are clean and drivable', () => {
    for (const d of [valley, sprint] as PieceTrackData[]) {
      const lay = layoutPieces(d)
      expect(findOverlaps(lay, 14).size).toBe(0)
      const t = new Track(piecesToTrackData(d))
      const s = new CarState()
      placeCar(s, t, t.startIdx)
      run(t, s, go, 3)
      expect(s.speed).toBeGreaterThan(15)
      expect(s.onIsland).toBe(true)
    }
  })
})

describe('roundabouts', () => {
  const data = (t: 'L' | 'R' | 'S'): PieceTrackData => ({ format: 'pieces', name: 'rb', heading: 0, pieces: [{ k: 'roundabout', t }, { k: 'straight' }] })

  it('exits left, right or straight on, ending where a 90 bend or two straights would', () => {
    const C = ROUNDABOUT.reach
    const want = { L: [C, C, 90], R: [-C, C, 270], S: [0, 2 * C, 0] } as const
    for (const t of ['L', 'R', 'S'] as const) {
      const end = layoutPieces(data(t)).ends[0]
      expect(end.x).toBeCloseTo(want[t][0], 6)
      expect(end.z).toBeCloseTo(want[t][1], 6)
      expect(end.deg).toBe(want[t][2])
    }
  })

  it('has a smooth driving line (no jumps between points, gentle direction changes)', () => {
    for (const t of ['L', 'R', 'S'] as const) {
      const p = layoutPieces(data(t)).piecePts[0]
      // Only the driving line: the ring / arm footprint points are appended after it.
      const line: number[][] = []
      for (let i = 0; i < p.length; i += 3) line.push([p[i], p[i + 1]])
      const drive = line.slice(0, line.length - 18)
      for (let i = 1; i < drive.length; i++) expect(Math.hypot(drive[i][0] - drive[i - 1][0], drive[i][1] - drive[i - 1][1])).toBeLessThan(4.5)
      for (let i = 2; i < drive.length; i++) {
        const a = Math.atan2(drive[i - 1][0] - drive[i - 2][0], drive[i - 1][1] - drive[i - 2][1])
        const b = Math.atan2(drive[i][0] - drive[i - 1][0], drive[i][1] - drive[i - 1][1])
        expect(Math.abs(wrap(b - a))).toBeLessThan(0.5)
      }
    }
  })

  it('counts the whole ring and every arm as road, the island as grass', () => {
    const t = new Track(piecesToTrackData(data('L')))
    const g = makeGroundSample()
    const C = ROUNDABOUT.reach
    // Far side of the ring from the driving line (centre is at (0, C)); the unused right arm; the island.
    t.query(-ROUNDABOUT.ring, C, -1, g)
    expect(g.roadness).toBeGreaterThan(0.95)
    t.query(-C + 2, C, -1, g)
    expect(g.roadness).toBeGreaterThan(0.95)
    t.query(2, C + 2, -1, g)
    expect(g.wGrass).toBeGreaterThan(0.9)
  })

  it('can be driven through', () => {
    const t = new Track(piecesToTrackData({ format: 'pieces', name: 'rb', heading: 225, pieces: parsePieces('S OS S S') }))
    const s = new CarState()
    placeCar(s, t, t.startIdx)
    let offRoad = 0
    for (let i = 0; i < Math.round(25 / SIM_DT); i++) {
      const j = Math.min(t.n - 1, s.trackIdx + 8)
      const want = Math.atan2(t.px[j] - s.x, t.pz[j] - s.z)
      const travel = s.speed > 3 ? Math.atan2(s.vx, s.vz) : s.heading
      const c: Controls = { throttle: s.speed < 14 ? 1 : 0, steer: Math.max(-1, Math.min(1, wrap(travel - want) * 4)), handbrake: false, brake: 0 }
      stepCar(s, c, t, SIM_DT)
      if (s.wheelsOnGrass >= 2) offRoad++
      if (s.trackS > t.finishS) break
    }
    expect(s.trackS).toBeGreaterThan(t.finishS)
    expect(offRoad * SIM_DT).toBeLessThan(0.5)
  })
})

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

describe('stage scenery', () => {
  it('placed scenery and the AUTO SCENERY switch pass through to the track data', () => {
    const d: PieceTrackData = {
      format: 'pieces',
      name: 's',
      heading: 225,
      pieces: [{ k: 'straight' }],
      scenery: [{ m: 'pine-tall', x: 10, z: -20, r: 45 }],
      autoScenery: false,
    }
    const td = piecesToTrackData(d)
    expect(td.scenery).toEqual([{ m: 'pine-tall', x: 10, z: -20, r: 45 }])
    expect(td.autoScenery).toBe(false)
  })
})

describe('dust', () => {
  const drive = (surface: 'tarmac' | 'dirt' | 'sand', moveX = 0) => {
    const t = straight(surface)
    const s = new CarState()
    placeCar(s, t, 0)
    run(t, s, go, 0.5)
    if (moveX) {
      s.x += moveX
      run(t, s, go, SIM_DT)
    }
    return s
  }

  it('none on tarmac, from all four tyres of a 4WD car on dirt', () => {
    expect(Math.max(...drive('tarmac').dust)).toBe(0)
    const g = drive('dirt')
    for (let w = 0; w < 4; w++) expect(g.dust[w]).toBeGreaterThan(0.2)
  })

  it('kicked up off the road even from a tarmac stage', () => {
    const s = drive('tarmac', 12)
    expect(Math.min(...s.dust)).toBeGreaterThan(0.2)
  })

  it('only the rear tyres of a rear-drive car', () => {
    const before = tuning.driveFront
    tuning.driveFront = 0
    try {
      const g = drive('dirt')
      expect(g.dust[0] + g.dust[1]).toBe(0)
      expect(Math.min(g.dust[2], g.dust[3])).toBeGreaterThan(0.2)
    } finally {
      tuning.driveFront = before
    }
  })
})

describe('surfaces', () => {
  const at = (surface: string, x = 0) => {
    const g = makeGroundSample()
    straight(surface).query(x, 100, -1, g)
    return g
  }
  /** A car on a straight of `surface` already doing `v` m/s (wide road unless `road` is given). */
  const rolling = (surface: string, v: number, extra: Partial<TrackData> = { width: 600, island: 800 }) => {
    const t = straight(surface, extra)
    const s = new CarState()
    placeCar(s, t, 2)
    s.vx = Math.sin(s.heading) * v
    s.vz = Math.cos(s.heading) * v
    s.speed = v
    return { t, s }
  }

  it('old names: gravel (and grass) load as dirt, sand as sand, anything unknown as dirt', () => {
    expect(at('gravel').wDirt).toBeCloseTo(1)
    expect(at('dirt').wDirt).toBeCloseTo(1)
    expect(at('mud').wDirt).toBeCloseTo(1)
    const sand = at('sand')
    expect(sand.wSand).toBeCloseTo(1)
    expect(sand.wDirt + sand.wTarmac).toBeCloseTo(0)
  })

  it('the piece notation takes tarmac, dirt, sand and the old gravel', () => {
    expect(parsePieces('dirt S sand S gravel S tarmac S').map((p) => p.surface)).toEqual(['dirt', 'sand', 'dirt', 'tarmac'])
  })

  it('top speed: sand below dirt below tarmac', () => {
    const top = (surface: string) => {
      const t = straight(surface)
      const s = new CarState()
      placeCar(s, t, 2)
      run(t, s, go, 25)
      return s.speed
    }
    const tar = top('tarmac')
    const dirt = top('dirt')
    const sand = top('sand')
    expect(dirt).toBeLessThan(tar * 0.92)
    expect(sand).toBeLessThan(dirt * 0.95)
  })

  it('sand drags you down when you lift off, more than dirt', () => {
    const lift = (surface: string) => {
      const { t, s } = rolling(surface, 25)
      run(t, s, coast, 1.5)
      return s.speed
    }
    expect(lift('sand')).toBeLessThan(lift('dirt') - 1)
  })

  it('braking on sand takes longer to stop than on tarmac', () => {
    const brake: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 1 }
    const stop = (surface: string) => {
      const { t, s } = rolling(surface, 25)
      const s0 = s.trackS
      for (let i = 0; i < 10 / SIM_DT && s.speed > 0.5; i++) stepCar(s, brake, t, SIM_DT)
      return s.trackS - s0
    }
    expect(stop('sand')).toBeGreaterThan(stop('tarmac') * 1.05)
  })

  it('a slide on sand straightens sooner than the same slide on dirt', () => {
    const recover = (surface: string) => {
      const { t, s } = rolling(surface, 22)
      run(t, s, { throttle: 1, steer: 1, handbrake: true, brake: 0 }, 0.4)
      expect(Math.abs(s.slipAngle)).toBeGreaterThan(0.25)
      let time = 0
      while (Math.abs(s.slipAngle) > 0.1 && time < 6) {
        stepCar(s, coast, t, SIM_DT)
        time += SIM_DT
      }
      return time
    }
    const dirt = recover('dirt')
    const sand = recover('sand')
    expect(sand).toBeLessThan(dirt * 0.85)
  })

  it('the driven tyres kick up dust on sand', () => {
    const { t, s } = rolling('sand', 0, {})
    run(t, s, go, 0.5)
    for (let w = 0; w < 4; w++) expect(s.dust[w]).toBeGreaterThan(0.2)
    expect(Math.min(...s.wheelSand)).toBeGreaterThan(0.9)
  })

  it('Surface weights blend smoothly where sand meets tarmac', () => {
    const t = new Track({
      name: 'mixed',
      width: 10,
      verge: 1.5,
      island: 18,
      closed: false,
      points: [
        { x: 0, z: 0, e: 0, surface: 'sand' },
        { x: 0, z: 200, e: 0, surface: 'tarmac' },
        { x: 0, z: 400, e: 0 },
      ],
    })
    const g = makeGroundSample()
    let last = -1
    let biggest = 0
    for (let z = 150; z <= 250; z += 0.5) {
      t.query(0, z, -1, g)
      expect(g.wTarmac + g.wSand + g.wDirt).toBeCloseTo(1, 5)
      if (last >= 0) biggest = Math.max(biggest, Math.abs(g.wSand - last))
      last = g.wSand
    }
    t.query(0, 150, -1, g)
    expect(g.wSand).toBeCloseTo(1)
    t.query(0, 250, -1, g)
    expect(g.wTarmac).toBeCloseTo(1)
    // Half a metre apart: no hard switch.
    expect(biggest).toBeLessThan(0.15)
  })

  it('renaming gravel to dirt keeps the built-in Stages\' fingerprints (so best Times stay valid)', () => {
    const asGravel = (d: unknown) => JSON.parse(JSON.stringify(d).replace(/"surface": ?"dirt"/g, '"surface":"gravel"'))
    for (const d of [valley, sprint, stage1]) {
      expect(JSON.stringify(d)).toContain('dirt')
      expect(stageFingerprint(d)).toBe(stageFingerprint(asGravel(d)))
    }
    // A real change still changes it.
    const changed = JSON.parse(JSON.stringify(valley).replace('"surface":"dirt"', '"surface":"sand"'))
    expect(stageFingerprint(changed)).not.toBe(stageFingerprint(valley))
  })

  it('an old stage with a grass road loads it as dirt (grass is only off-road now)', () => {
    const t = straight('grass')
    const g = makeGroundSample()
    t.query(0, 100, -1, g)
    expect(g.wDirt).toBeCloseTo(1)
    expect(g.wGrass).toBeCloseTo(0)
    t.query(20, 100, -1, g)
    expect(g.wGrass).toBeCloseTo(1)
  })
})

describe('weather', () => {
  it('rolls every kind, and ?weather= forces one', () => {
    expect([0, 0.3, 0.6, 0.99].map((r) => rollWeather(r))).toEqual(['clear', 'rain', 'snow', 'fog'])
    expect(rollWeather(0, 'snow')).toBe('snow')
    expect(rollWeather(0.99, 'nonsense')).toBe('fog')
  })

  it('night is its own roll (any weather), and ?time= forces it', () => {
    expect(rollTime(0)).toBe('night')
    expect(rollTime(NIGHT_CHANCE)).toBe('day')
    expect(rollTime(0, 'day')).toBe('day')
    expect(rollTime(0.99, 'night')).toBe('night')
  })

  it('rain takes 10% of the grip and snow 30%; fog none', () => {
    expect(weatherGrip('clear')).toBe(1)
    expect(weatherGrip('fog')).toBe(1)
    expect(weatherGrip('rain')).toBeCloseTo(0.9)
    expect(weatherGrip('snow')).toBeCloseTo(0.7)
  })

  it('less grip stops the car over a longer distance', () => {
    const brake: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 1 }
    const stopFrom = (grip: number) => {
      const t = straight('tarmac')
      t.weatherGrip = grip
      const s = new CarState()
      placeCar(s, t, 2)
      run(t, s, go, 6)
      const v0 = s.speed
      const s0 = s.trackS
      for (let i = 0; i < 2000 && s.speed > 0.5; i++) stepCar(s, brake, t, SIM_DT)
      return (s.trackS - s0) / v0 ** 2
    }
    expect(stopFrom(weatherGrip('snow'))).toBeGreaterThan(stopFrom(1) * 1.05)
  })

  it('is felt below the limit: snow accelerates slower and turns less at part lock', () => {
    const drive = (grip: number) => {
      const t = straight('tarmac', { width: 200, island: 300 })
      t.weatherGrip = grip
      const s = new CarState()
      placeCar(s, t, 20)
      let i = 0
      for (; i < 1200 && s.speed < 25; i++) stepCar(s, go, t, SIM_DT)
      const h0 = s.heading
      run(t, s, { throttle: 0.6, steer: 0.5, handbrake: false, brake: 0 }, 1)
      return { accel: i * SIM_DT, turn: Math.abs(s.heading - h0) }
    }
    const dry = drive(1)
    const snow = drive(weatherGrip('snow'))
    expect(snow.accel).toBeGreaterThan(dry.accel * 1.2)
    expect(snow.turn).toBeLessThan(dry.turn * 0.85)
  })
})

describe('lamps', () => {
  it('the handbrake lights the brake lamps too', () => {
    const t = straight('tarmac')
    const s = new CarState()
    placeCar(s, t, 2)
    run(t, s, go, 1)
    expect(s.brakeLamp).toBe(0)
    run(t, s, { throttle: 1, steer: 0, handbrake: true, brake: 0 }, SIM_DT)
    expect(s.brakeLamp).toBe(1)
  })
})

describe('puddles', () => {
  it('cover a small share of the ground in clusters of cells, the same every time', async () => {
    const { inPuddle } = await import('../src/sim/puddles')
    let n = 0
    let total = 0
    for (let x = -200; x < 200; x += 0.5)
      for (let z = -200; z < 200; z += 0.5) {
        total++
        if (inPuddle(x, z)) n++
      }
    const share = n / total
    expect(share).toBeGreaterThan(0.03)
    expect(share).toBeLessThan(0.2)
    expect(inPuddle(12.3, 45.6)).toBe(inPuddle(12.3, 45.6))
  })

  it('cost grip only on a wet Road, and tyres throw spray in the rain', async () => {
    const { inPuddle } = await import('../src/sim/puddles')
    // Find a puddle on the Road's centreline of a straight.
    let pz = 0
    for (let z = 100; z < 1000; z += 0.25) {
      if (inPuddle(0, z) && inPuddle(-1.5, z) && inPuddle(1.5, z)) {
        pz = z
        break
      }
    }
    expect(pz).toBeGreaterThan(0)
    // Grip shows in how fast a full-lock turn rotates the car at speed.
    const yawAt = (wet: number) => {
      const t = straight('tarmac')
      t.wet = wet
      const s = new CarState()
      placeCar(s, t, 2)
      s.x = 0
      s.z = pz
      s.heading = 0
      s.vz = 25
      s.vx = 0
      stepCar(s, { throttle: 1, brake: 0, steer: 1, handbrake: false }, t, SIM_DT)
      return { yaw: Math.abs(s.yawRate), wet: s.wheelWet[0] }
    }
    const dry = yawAt(0)
    const wet = yawAt(1)
    expect(dry.wet).toBe(0)
    // In the puddle: wet (2 = puddle) and less grip to turn with.
    expect(wet.wet).toBe(2)
    expect(wet.yaw).toBeLessThanOrEqual(dry.yaw)
    // Drive a little on a wet Road: spray from the tyres.
    const t = straight('tarmac')
    t.wet = 1
    const s = new CarState()
    placeCar(s, t, 2)
    for (let i = 0; i < 240; i++) stepCar(s, { throttle: 1, brake: 0, steer: 0, handbrake: false }, t, SIM_DT)
    expect(Math.max(...s.spray)).toBeGreaterThan(0.2)
    expect(Math.max(...s.dust)).toBe(0)
  })
})
