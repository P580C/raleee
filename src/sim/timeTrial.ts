/**
 * A Time Trial run: the rules around the car for one go at a Stage. Pure and step-driven (no rendering),
 * so it runs the same in the game and in tests.
 *
 *  - Countdown 3-2-1-GO holds the car on the line; the Time starts at GO.
 *  - Checkpoints spaced along the Road give split Times (compared with the best run's) and must all be
 *    passed, in order and near the Road, before the finish line counts.
 *  - An impact above tuning.crashImpact is a Crash: the car stops and the run ends.
 *  - Getting stuck or falling off still auto-resets onto the Road (with a fade); the Time keeps running.
 *  - The best Time per Stage and car, with its splits and Ghost, lives in a RecordStore. A finished run
 *    that beats it (or the first one) replaces it, unless saving is off (editor test drives).
 */
import { tuning as T } from '../tuning'
import { wrapAngle } from './math'
import type { Track } from './track'
import { CarRun, ResetFade, StageCourse } from './carRun'
import { placeCar, type CarState, type Controls } from './vehicle'
import type { TimeOfDay, Weather } from './weather'

/** Ghost samples per second. */
export const GHOST_RATE = 20
/** Numbers per Ghost sample: x, y, z, heading, roll, pitch. */
const GHOST_STRIDE = 6

export type RunPhase = 'countdown' | 'running' | 'finished' | 'crashed'

export interface Conditions {
  weather: Weather
  timeOfDay: TimeOfDay
}

/** The best run on a Stage with a car. */
export interface TrialRecord {
  /** The Time (s). */
  time: number
  /** Time at each checkpoint (s), in order. */
  splits: number[]
  /** Ghost poses from GO, GHOST_RATE per second: x, y, z, heading, roll, pitch per sample. */
  ghost: number[]
  conditions: Conditions
  /** ISO date it was set. */
  date: string
  /** Fingerprint of the Stage data it was set on (an edited Stage no longer matches). */
  fingerprint: string
}

export interface RecordStore {
  get(stageId: string, carId: string): TrialRecord | null
  put(stageId: string, carId: string, record: TrialRecord): void
}

/** Records kept in memory (tests, or when storage is unavailable). */
export class MemoryRecordStore implements RecordStore {
  private readonly map = new Map<string, TrialRecord>()
  get(stageId: string, carId: string): TrialRecord | null {
    return this.map.get(`${stageId}|${carId}`) ?? null
  }
  put(stageId: string, carId: string, record: TrialRecord): void {
    this.map.set(`${stageId}|${carId}`, record)
  }
}

/** A short stable hash of a Stage's data (FNV-1a over its JSON), so records follow edits. */
export function stageFingerprint(data: unknown): string {
  // Hash dirt under its old stored name, so renaming gravel to dirt (in built-in Stages, or when the editor
  // saves) doesn't change the fingerprint of an unchanged layout and throw away its best Times.
  const s = JSON.stringify(data, (k, v) => (k === 'surface' && v === 'dirt' ? 'gravel' : v))
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export interface Split {
  /** Time at the checkpoint (s). */
  time: number
  /** Difference from the best run's split here (s; negative = ahead), or null with no best. */
  delta: number | null
}

export interface RunResult {
  time: number
  /** The best Time before this run, or null if there was none. */
  best: number | null
  /** time - best, or null. */
  delta: number | null
  newBest: boolean
}

export interface TimeTrialOptions {
  track: Track
  /** The car state the sim steps (and the previous one, for interpolation after a teleport). */
  prev: CarState
  curr: CarState
  stageId: string
  /** stageFingerprint of the Stage's data. */
  fingerprint: string
  store: RecordStore
  /** Called after the car is placed somewhere new (restart, auto-reset). */
  onTeleport?: () => void
}

export class TimeTrialRun {
  /** The car driving this run (records are kept per car). Set before restart(). */
  carId = ''
  conditions: Conditions = { weather: 'clear', timeOfDay: 'day' }
  /** Write records (off for editor test drives). */
  save = true

  phase: RunPhase = 'countdown'
  /** Countdown beat showing: 3, 2, 1, then 0 = GO (from GO on). */
  beat = 3
  /** Seconds since GO; keeps running after the finish or a Crash (for the Ghost). 0 before GO. */
  sinceGo = 0
  readonly splits: Split[] = []
  /** The best record for this Stage and car when the run started (null if none). */
  best: TrialRecord | null = null
  result: RunResult | null = null

  private readonly course: StageCourse
  private readonly car: CarRun
  private readonly prev: CarState
  private readonly curr: CarState
  private readonly store: RecordStore
  private readonly stageId: string
  private readonly fingerprint: string
  private readonly onTeleport?: () => void
  private readonly fader = new ResetFade()
  private countdownT = 0
  private ghost: number[] = []
  private nextSample = 0

  constructor(o: TimeTrialOptions) {
    this.course = new StageCourse(o.track)
    this.car = new CarRun(this.course)
    this.prev = o.prev
    this.curr = o.curr
    this.store = o.store
    this.stageId = o.stageId
    this.fingerprint = o.fingerprint
    this.onTeleport = o.onTeleport
  }

  /** The Time (s): from GO to the finish (stops there). */
  get time(): number {
    return this.car.total
  }
  /** Furthest distance covered along the Stage from the start line (m). */
  get distance(): number {
    return this.car.distance
  }
  /** Checkpoint positions: distance from the start line (m), in order. */
  get checkpoints(): readonly number[] {
    return this.course.checkpoints
  }
  /** Distance from the start line to the finish line (m). */
  get length(): number {
    return this.course.length
  }
  /** Black fade over the screen (0..1) for restarts and auto-resets. */
  get fade(): number {
    return this.fader.fade
  }

  /** Back to the start line and the countdown, with this Stage and car's current best. */
  restart(): void {
    this.phase = 'countdown'
    this.beat = 3
    this.countdownT = 0
    this.sinceGo = 0
    this.splits.length = 0
    this.car.clear()
    this.ghost = []
    this.nextSample = 0
    this.result = null
    const rec = this.store.get(this.stageId, this.carId)
    this.best = rec && rec.fingerprint === this.fingerprint ? rec : null
    this.teleport(this.course.track.startIdx)
    this.fader.in(0.6)
  }

  /** Called every sim step, before stepCar: the car can't move before GO, or after the finish or a Crash. */
  filterControls(c: Controls): void {
    if (this.phase === 'running') return
    c.throttle = 0
    c.brake = 0
    c.handbrake = false
    if (this.phase === 'crashed') c.steer = 0
  }

  /** Called every sim step, after stepCar, with that step's (filtered) controls. */
  stepRules(c: Controls, dt: number): void {
    if (this.phase === 'countdown') {
      this.countdownT += dt
      const beatLen = T.countdownBeat
      this.beat = Math.max(0, 3 - Math.floor(this.countdownT / beatLen))
      if (this.countdownT >= 3 * beatLen) this.go()
      return
    }
    this.sinceGo += dt
    const ev = this.car.step(this.curr, c, dt, !this.fader.busy)
    if (this.phase !== 'running') return
    if (ev === 'crash') {
      this.phase = 'crashed'
      return
    }
    this.recordGhost()
    if (ev === 'split') {
      const i = this.car.splits.length - 1
      const t = this.car.splits[i]
      const bestSplit = this.best?.splits[i]
      this.splits.push({ time: t, delta: bestSplit !== undefined ? t - bestSplit : null })
    } else if (ev === 'finish') this.finish()
    else if (ev === 'reset') this.fader.out()
  }

  /** Called every rendered frame with real elapsed time: fades for resets. */
  frame(dt: number): void {
    this.fader.frame(dt, () => {
      this.teleport(this.car.resetIdx)
      this.car.placed()
    })
  }

  private go(): void {
    this.phase = 'running'
    this.beat = 0
    this.sinceGo = 0
    this.car.start()
    this.recordGhost()
  }

  private finish(): void {
    this.phase = 'finished'
    const time = this.car.total
    const prevBest = this.best ? this.best.time : null
    const newBest = prevBest === null || time < prevBest
    this.result = { time, best: prevBest, delta: prevBest === null ? null : time - prevBest, newBest }
    if (newBest && this.save) {
      this.store.put(this.stageId, this.carId, {
        time,
        splits: this.splits.map((sp) => sp.time),
        ghost: this.ghost,
        conditions: { ...this.conditions },
        date: new Date().toISOString(),
        fingerprint: this.fingerprint,
      })
    }
  }

  /** Sample the car's pose for the Ghost at GHOST_RATE (evenly spaced from GO). */
  private recordGhost(): void {
    if (this.car.time + 1e-9 < this.nextSample) return
    const s = this.curr
    const r2 = (v: number) => Math.round(v * 100) / 100
    const r3 = (v: number) => Math.round(v * 1000) / 1000
    this.ghost.push(r2(s.x), r2(s.y), r2(s.z), r3(s.heading), r3(s.groundRoll + s.roll), r3(s.groundPitch + s.pitch))
    this.nextSample += 1 / GHOST_RATE
  }

  private teleport(idx: number): void {
    placeCar(this.curr, this.course.track, idx)
    this.prev.copyFrom(this.curr)
    this.onTeleport?.()
  }
}

export interface GhostPose {
  x: number
  y: number
  z: number
  heading: number
  roll: number
  pitch: number
}

/** Plays a record's Ghost back: the pose at any Time since GO, interpolated between samples. */
export class GhostReader {
  /** Seconds the Ghost lasts (its record's Time). */
  readonly duration: number
  private readonly g: number[]
  private readonly count: number

  constructor(record: TrialRecord) {
    this.g = record.ghost
    this.count = Math.floor(record.ghost.length / GHOST_STRIDE)
    this.duration = record.time
  }

  /** Pose at `t` seconds after GO into `out`. Returns false once the Ghost has finished (out holds its last pose). */
  pose(t: number, out: GhostPose): boolean {
    const g = this.g
    if (this.count === 0) return false
    const f = Math.max(0, t * GHOST_RATE)
    const i = Math.min(Math.floor(f), this.count - 1)
    const j = Math.min(i + 1, this.count - 1)
    const k = i === j ? 0 : f - i
    const a = i * GHOST_STRIDE
    const b = j * GHOST_STRIDE
    out.x = g[a] + (g[b] - g[a]) * k
    out.y = g[a + 1] + (g[b + 1] - g[a + 1]) * k
    out.z = g[a + 2] + (g[b + 2] - g[a + 2]) * k
    out.heading = g[a + 3] + wrapAngle(g[b + 3] - g[a + 3]) * k
    out.roll = g[a + 4] + (g[b + 4] - g[a + 4]) * k
    out.pitch = g[a + 5] + (g[b + 5] - g[a + 5]) * k
    return t <= this.duration
  }
}
