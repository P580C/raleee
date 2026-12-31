import { describe, expect, it } from 'vitest'
import { assetById, buildAsset } from '../src/assets/catalogue'
import { placeParts, type Stance } from '../src/assets/recipes/swarmGenerator'
import { buildScenery } from '../src/render/scenery'
import { groundHeight, shapeGround, cellsUnder } from '../src/sim/ground'
import { parsePieces, piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { circleVsObstacle } from '../src/sim/obstacles'
import { FOOT_REACH, MACHINE_RADIUS, planPatrol, POSE, poseAt, type Patrol } from '../src/sim/swarmGenerator'
import { makeGroundSample, Track, type SceneryItem } from '../src/sim/track'
import { CarState, placeCar, SIM_DT, stepCar } from '../src/sim/vehicle'

// Heading 0 = +z: the Road runs up the z axis from the origin, 14 m wide.
const stage = (extra: Partial<PieceTrackData> = {}) => piecesToTrackData({ format: 'pieces', name: 't', heading: 0, pieces: parsePieces('S S S S S S S S'), ...extra } as PieceTrackData)
const generator = (x: number, z: number, r = 0): SceneryItem => ({ m: 'swarm-generator', x, z, r })
const g = makeGroundSample()

function each(p: Patrol, fn: (pose: Float32Array, t: number) => void, dt = 0.1): void {
  const pose = new Float32Array(POSE.size)
  for (let t = 0; t < p.duration * 1.2; t += dt) {
    poseAt(p, t, pose)
    fn(pose, t)
  }
}
/** The ground beside the Road with a hill of one step on it. */
function hill(): Track {
  const flat = new Track(stage())
  return new Track(stage({ ground: shapeGround(undefined, flat, cellsUnder(undefined, 32, 140, 14), 'lift') }))
}

describe('swarm generators', () => {
  it('drive a loop from where they were placed, facing as placed, never on the Road', () => {
    const track = new Track(stage())
    for (const turn of [0, 1, 2.5, 4]) {
      const p = planPatrol(track, 28, 120, turn, [])
      expect(p.route.length).toBeGreaterThan(20)
      const pose = new Float32Array(POSE.size)
      poseAt(p, 0, pose)
      expect(pose[POSE.x]).toBeCloseTo(28, 1)
      expect(pose[POSE.z]).toBeCloseTo(120, 1)
      expect(Math.cos(pose[POSE.travel] + p.facing - turn)).toBeGreaterThan(0.995)
      let x = pose[POSE.x]
      let z = pose[POSE.z]
      each(p, (q) => {
        track.query(q[POSE.x], q[POSE.z], -1, g)
        expect(g.offDist).toBeGreaterThan(MACHINE_RADIUS)
        // No jumps, the join between two laps included.
        expect(Math.hypot(q[POSE.x] - x, q[POSE.z] - z)).toBeLessThan(0.36)
        x = q[POSE.x]
        z = q[POSE.z]
      })
    }
  })

  it('climb steps: feet never in the rock, body clear of it, legs long enough', () => {
    const track = hill()
    const p = planPatrol(track, 32, 112, 0, [])
    expect(p.climb).toBeGreaterThan(2)
    let highest = 0
    const stance: Stance = { feet: new Float32Array(4), crouch: 0, steer: 0, spin: 0, hatch: 0 }
    each(p, (q) => {
      const yaw = q[POSE.travel] + p.facing
      highest = Math.max(highest, q[POSE.y])
      for (let k = 0; k < 4; k++) {
        const a = yaw + Math.PI / 4 + (k * Math.PI) / 2
        const ground = groundHeight(track, q[POSE.x] + Math.sin(a) * FOOT_REACH, q[POSE.z] + Math.cos(a) * FOOT_REACH, g)
        expect(q[POSE.foot + k]).toBeGreaterThan(ground - 0.15)
        ;(stance.feet as Float32Array)[k] = q[POSE.foot + k] - q[POSE.y]
      }
      expect(q[POSE.y] + 1.8 - 0.4 * q[POSE.crouch]).toBeGreaterThan(groundHeight(track, q[POSE.x], q[POSE.z], g))
      stance.crouch = q[POSE.crouch]
      // The end of each shin meets its ankle.
      const ends: number[][] = []
      const feet: number[][] = []
      placeParts(stance, 4, (part, k, x, y, z, yaw, pitch) => {
        if (part === 'shin') ends[k] = [x + Math.sin(yaw) * Math.cos(pitch) * 2.75, y + Math.sin(pitch) * 2.75, z + Math.cos(yaw) * Math.cos(pitch) * 2.75]
        if (part === 'foot') feet[k] = [x, y, z]
      })
      ends.forEach((e, k) => expect(Math.hypot(e[0] - feet[k][0], e[1] - feet[k][1], e[2] - feet[k][2])).toBeLessThan(0.05))
    })
    expect(highest).toBeGreaterThan(2.4)
  })

  it('stop and open the hatch', () => {
    const p = planPatrol(new Track(stage()), 28, 120, 0, [])
    let open = 0
    each(p, (q) => (open = Math.max(open, q[POSE.hatch])), 0.05)
    expect(open).toBeCloseTo(1, 2)
  })

  it('stand still where there is no room to drive', () => {
    const p = planPatrol(new Track(stage()), 2, 120, 0.5, [])
    expect(p.route).toEqual([])
    each(p, (q) => expect([q[POSE.x], q[POSE.z]]).toEqual([2, 120]))
  })

  it('keep clear of Scenery, planted rocks and each other', () => {
    const scenery = [generator(28, 100), generator(30, 125), { m: 'house-cream', x: 36, z: 160, r: 0 }, generator(-28, 60)]
    const data = stage({ scenery })
    const track = new Track(data)
    const { obstacles, swarm } = buildScenery(track, data)
    expect(obstacles.length).toBeGreaterThan(20)
    expect(swarm!.swarm.patrols.filter((p) => p.route.length)).toHaveLength(3)
    const s = swarm!.swarm
    for (let t = 0; t < 120; t += 0.25) {
      s.step(0.25)
      const at = s.solids.map((o) => [o.cx, o.cz])
      for (const [x, z] of at) expect(obstacles.some((o) => circleVsObstacle(x, z, MACHINE_RADIUS - 0.3, o))).toBe(false)
      for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) expect(Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1])).toBeGreaterThan(8)
    }
  })

  it('stop a car that drives into one, and are the same in every run', () => {
    const data = stage({ scenery: [generator(28, 120)], autoScenery: false })
    const track = new Track(data)
    const { swarm } = buildScenery(track, data)
    track.movers = swarm!.swarm.solids
    const drive = () => {
      swarm!.reset()
      const car = new CarState()
      placeCar(car, track, track.startIdx)
      Object.assign(car, { x: 28, z: 100, heading: 0, vz: 26 })
      let hit = 0
      for (let t = 0; t < 2; t += SIM_DT) {
        swarm!.swarm.step(SIM_DT)
        stepCar(car, { steer: 0, throttle: 0, handbrake: false, brake: 0 } as never, track, SIM_DT)
        hit = Math.max(hit, car.hitImpact)
      }
      return [hit, car.x, car.z]
    }
    const first = drive()
    expect(first[0]).toBeGreaterThan(3)
    expect(first[2]).toBeLessThan(118)
    expect(drive()).toEqual(first)
  })

  it('leaves a Stage without one as it was', () => {
    const { swarm } = buildScenery(new Track(stage()), stage())
    expect(swarm).toBeNull()
  })

  it('is about 9 m tall, beside a car 8 m long', () => {
    expect(buildAsset(assetById('swarm-generator')!.entry).size[1]).toBeCloseTo(9, 0)
  })
})
