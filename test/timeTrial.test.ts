import { describe, expect, it } from 'vitest'
import { convexHull, makeObstacle } from '../src/sim/obstacles'
import { GhostReader, MemoryRecordStore, stageFingerprint, TimeTrialRun, type GhostPose, type TrialRecord } from '../src/sim/timeTrial'
import { Track, type TrackData } from '../src/sim/track'
import { CarState, placeCar, SIM_DT, stepCar, type Controls } from '../src/sim/vehicle'
import { tuning } from '../src/tuning'

const go: Controls = { throttle: 1, steer: 0, handbrake: false, brake: 0 }
const coast: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }

/** A straight 800 m Stage (finish at z = 800) with a run-out after it. */
function stageData(): TrackData {
  return {
    name: 'tt',
    width: 10,
    verge: 1.5,
    island: 18,
    closed: false,
    points: [
      { x: 0, z: 0, e: 0, surface: 'tarmac' },
      { x: 0, z: 400, e: 0 },
      { x: 0, z: 800, e: 0, finish: true },
      { x: 0, z: 1200, e: 0 },
    ],
  }
}

function setup(store = new MemoryRecordStore(), fingerprint = 'f1') {
  const track = new Track(stageData())
  const prev = new CarState()
  const curr = new CarState()
  const run = new TimeTrialRun({ track, prev, curr, stageId: 'stage', fingerprint, store })
  run.carId = 'coupe'
  run.conditions = { weather: 'rain', timeOfDay: 'night' }
  run.restart()
  return { track, curr, run, store }
}

type Ctx = ReturnType<typeof setup>

/** Step the run like the game does: filter controls, step the car, apply the rules, then the frame. */
function step(ctx: Ctx, c: Controls, seconds: number, each?: () => void): void {
  const n = Math.round(seconds / SIM_DT)
  for (let i = 0; i < n; i++) {
    const cc = { ...c }
    ctx.run.filterControls(cc)
    stepCar(ctx.curr, cc, ctx.track, SIM_DT)
    ctx.run.stepRules(cc, SIM_DT)
    ctx.run.frame(SIM_DT)
    each?.()
  }
}

const countdown = () => 3 * tuning.countdownBeat

/** Through the countdown, then drive until the run ends (or a minute passes). */
function driveToEnd(ctx: Ctx, c: Controls = go, each?: () => void): void {
  step(ctx, c, countdown() + SIM_DT)
  for (let i = 0; i < 60 / SIM_DT && ctx.run.phase === 'running'; i++) step(ctx, c, SIM_DT, each)
}

describe('time trial: countdown', () => {
  it('holds the car on the line through 3-2-1, even with throttle held, then lets it go at GO', () => {
    const ctx = setup()
    const z0 = ctx.curr.z
    const beats = new Set<number>()
    step(ctx, go, countdown() - SIM_DT, () => beats.add(ctx.run.beat))
    expect(ctx.run.phase).toBe('countdown')
    expect([...beats]).toEqual([3, 2, 1])
    expect(ctx.curr.speed).toBeLessThan(0.01)
    expect(Math.abs(ctx.curr.z - z0)).toBeLessThan(0.01)
    expect(ctx.run.time).toBe(0)
    step(ctx, go, 2 * SIM_DT)
    expect(ctx.run.phase).toBe('running')
    expect(ctx.run.beat).toBe(0)
    step(ctx, go, 1)
    expect(ctx.curr.speed).toBeGreaterThan(10)
  })

  it('starts the Time at GO, not at the first throttle', () => {
    const ctx = setup()
    step(ctx, coast, countdown() + SIM_DT)
    step(ctx, coast, 1)
    expect(ctx.run.time).toBeCloseTo(1, 1)
    step(ctx, go, 1)
    expect(ctx.run.time).toBeCloseTo(2, 1)
  })
})

describe('time trial: checkpoints and finish', () => {
  it('spaces checkpoints along the Road, at least two', () => {
    const { run } = setup()
    expect(run.length).toBeCloseTo(800, 0)
    expect(run.checkpoints.length).toBe(2)
    expect(run.checkpoints[0]).toBeGreaterThan(0)
    expect(run.checkpoints[1]).toBeLessThan(run.length)
  })

  it('gives a split at each checkpoint in order, with no comparison on a first run, then finishes', () => {
    const ctx = setup()
    driveToEnd(ctx)
    expect(ctx.run.phase).toBe('finished')
    expect(ctx.run.splits.length).toBe(2)
    expect(ctx.run.splits[0].time).toBeLessThan(ctx.run.splits[1].time)
    expect(ctx.run.splits[1].time).toBeLessThan(ctx.run.time)
    expect(ctx.run.splits.every((s) => s.delta === null)).toBe(true)
    expect(ctx.run.distance).toBeCloseTo(800, 0)
  })

  it("doesn't finish when the car gets past the finish without passing the checkpoints", () => {
    const ctx = setup()
    step(ctx, coast, countdown() + SIM_DT)
    // Jump straight to just past the finish line.
    placeCar(ctx.curr, ctx.track, ctx.track.finishIdx + 5)
    step(ctx, go, 1)
    expect(ctx.run.phase).toBe('running')
    expect(ctx.run.splits.length).toBe(0)
    expect(ctx.run.distance).toBeLessThan(ctx.run.checkpoints[0] + 50)
  })
})

describe('time trial: crash', () => {
  const block = convexHull([-5, -5, 5, -5, 5, 5, -5, 5])

  it('a heavy impact ends the run where the car hit', () => {
    const ctx = setup()
    ctx.track.obstacles = [makeObstacle(block, 3, 0, 0, 200, 0)]
    driveToEnd(ctx)
    expect(ctx.run.phase).toBe('crashed')
    expect(ctx.run.result).toBeNull()
    const z = ctx.curr.z
    step(ctx, go, 1)
    expect(ctx.curr.speed).toBe(0)
    expect(Math.abs(ctx.curr.z - z)).toBeLessThan(0.01)
    expect(ctx.run.distance).toBeGreaterThan(150)
    expect(ctx.run.distance).toBeLessThan(200)
  })

  it('a knock below the threshold does not', () => {
    const ctx = setup()
    ctx.track.obstacles = [makeObstacle(block, 3, 0, 0, 16, 0)]
    let hit = 0
    step(ctx, coast, countdown() + SIM_DT)
    step(ctx, { ...go, throttle: 0.5 }, 0.9, () => (hit = Math.max(hit, ctx.curr.hitImpact)))
    step(ctx, coast, 3, () => (hit = Math.max(hit, ctx.curr.hitImpact)))
    expect(hit).toBeGreaterThan(0.5)
    expect(hit).toBeLessThan(tuning.crashImpact)
    expect(ctx.run.phase).toBe('running')
  })
})

describe('time trial: records', () => {
  it('saves the first finished run as the best, with splits, Ghost and Conditions', () => {
    const ctx = setup()
    driveToEnd(ctx)
    expect(ctx.run.result).toMatchObject({ best: null, delta: null, newBest: true })
    const rec = ctx.store.get('stage', 'coupe')!
    expect(rec.time).toBe(ctx.run.time)
    expect(rec.splits).toEqual(ctx.run.splits.map((s) => s.time))
    expect(rec.ghost.length % 6).toBe(0)
    expect(rec.ghost.length / 6).toBeGreaterThan(ctx.run.time * 19)
    expect(rec.conditions).toEqual({ weather: 'rain', timeOfDay: 'night' })
    expect(rec.fingerprint).toBe('f1')
    // Kept per car.
    expect(ctx.store.get('stage', 'hatch')).toBeNull()
  })

  it('a faster run replaces the best and reports it; a slower one leaves it alone', () => {
    const ctx = setup()
    driveToEnd(ctx, { ...go, throttle: 0.7 })
    const first = ctx.run.time

    ctx.run.restart()
    driveToEnd(ctx)
    const r = ctx.run.result!
    expect(r.newBest).toBe(true)
    expect(r.best).toBe(first)
    expect(r.delta!).toBeLessThan(0)
    expect(ctx.run.splits.every((s) => s.delta !== null && s.delta < 0)).toBe(true)
    const fast = ctx.store.get('stage', 'coupe')!
    expect(fast.time).toBe(ctx.run.time)

    ctx.run.restart()
    driveToEnd(ctx, { ...go, throttle: 0.7 })
    expect(ctx.run.result).toMatchObject({ newBest: false, best: fast.time })
    expect(ctx.run.result!.delta!).toBeGreaterThan(0)
    expect(ctx.store.get('stage', 'coupe')).toBe(fast)
  })

  it('treats a record from an edited Stage (fingerprint changed) as no record', () => {
    const store = new MemoryRecordStore()
    const old: TrialRecord = {
      time: 1,
      splits: [0.3, 0.6],
      ghost: [],
      conditions: { weather: 'clear', timeOfDay: 'day' },
      date: '2026-01-01',
      fingerprint: 'old',
    }
    store.put('stage', 'coupe', old)
    const ctx = setup(store, 'f1')
    expect(ctx.run.best).toBeNull()
    driveToEnd(ctx)
    expect(ctx.run.result!.newBest).toBe(true)
    expect(store.get('stage', 'coupe')!.fingerprint).toBe('f1')
  })

  it('writes nothing with saving off (editor test drives)', () => {
    const ctx = setup()
    ctx.run.save = false
    ctx.run.restart()
    driveToEnd(ctx)
    expect(ctx.run.phase).toBe('finished')
    expect(ctx.store.get('stage', 'coupe')).toBeNull()
  })

  it('fingerprints Stage data: same data same print, any change a new one', () => {
    const a = stageData()
    const b = stageData()
    expect(stageFingerprint(a)).toBe(stageFingerprint(b))
    b.points[1].x = 1
    expect(stageFingerprint(a)).not.toBe(stageFingerprint(b))
  })
})

describe('time trial: Ghost', () => {
  it('replays where the car was at each Time of the best run, then reports it has finished', () => {
    const ctx = setup()
    const seen: { t: number; x: number; z: number; heading: number }[] = []
    const marks = [0.5, 2, 5, 9]
    driveToEnd(ctx, go, () => {
      const m = marks[seen.length]
      if (m !== undefined && ctx.run.time >= m) seen.push({ t: ctx.run.time, x: ctx.curr.x, z: ctx.curr.z, heading: ctx.curr.heading })
    })
    expect(seen.length).toBe(marks.length)
    const ghost = new GhostReader(ctx.store.get('stage', 'coupe')!)
    const pose: GhostPose = { x: 0, y: 0, z: 0, heading: 0, roll: 0, pitch: 0 }
    for (const s of seen) {
      expect(ghost.pose(s.t, pose)).toBe(true)
      expect(Math.hypot(pose.x - s.x, pose.z - s.z)).toBeLessThan(0.3)
      expect(Math.abs(pose.heading - s.heading)).toBeLessThan(0.02)
    }
    expect(ghost.duration).toBe(ctx.run.time)
    expect(ghost.pose(ctx.run.time + 1, pose)).toBe(false)
  })
})

describe('time trial: retry', () => {
  it('restart goes back to the countdown with the Time at zero, the same Conditions and the new best', () => {
    const ctx = setup()
    driveToEnd(ctx)
    const best = ctx.run.time
    ctx.run.restart()
    expect(ctx.run.phase).toBe('countdown')
    expect(ctx.run.time).toBe(0)
    expect(ctx.run.splits.length).toBe(0)
    expect(ctx.run.result).toBeNull()
    expect(ctx.run.conditions).toEqual({ weather: 'rain', timeOfDay: 'night' })
    expect(ctx.run.best!.time).toBe(best)
    expect(ctx.curr.speed).toBe(0)
  })
})
