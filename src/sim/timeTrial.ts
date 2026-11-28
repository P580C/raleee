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
import { CarState, placeCar, type Controls } from './vehicle'
import type { TimeOfDay, Weather } from './weather'

const FALL_RESET = 1.0
const STUCK_RESET = 1.5
const FADE_OUT = 0.22
const FADE_IN = 0.3
/** Checkpoints are spaced about this far apart along the Road (m), at least MIN_CHECKPOINTS per Stage. */
const CHECKPOINT_SPACING = 300
const MIN_CHECKPOINTS = 2
/** A checkpoint (or the finish) only counts when crossed: within this far past it (m). */
const CROSS_WINDOW = 40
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
  const s = JSON.stringify(data)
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
  /** The Time (s): from GO to the finish (stops there). */
  time = 0
  /** Seconds since GO; keeps running after the finish or a Crash (for the Ghost). 0 before GO. */
  sinceGo = 0
  readonly splits: Split[] = []
  /** Furthest distance covered along the Stage from the start line (m). */
  distance = 0
  /** The best record for this Stage and car when the run started (null if none). */
  best: TrialRecord | null = null
  result: RunResult | null = null
  /** Black fade over the screen (0..1) for restarts and auto-resets. */
  fade = 0
  /** Checkpoint positions: distance from the start line (m), in order. */
  readonly checkpoints: number[]
  /** Distance from the start line to the finish line (m). */
  readonly length: number

  private readonly track: Track
  private readonly prev: CarState
  private readonly curr: CarState
  private readonly store: RecordStore
  private readonly stageId: string
  private readonly fingerprint: string
  private readonly onTeleport?: () => void
  private readonly startS: number
  private countdownT = 0
  private nextCheckpoint = 0
  private lastProgress = 0
  private ghost: number[] = []
  private nextSample = 0
  private fallT = 0
  private stuckT = 0
  private resetPhase: 'drive' | 'out' | 'in' = 'drive'
  private pendingIdx = 0

  constructor(o: TimeTrialOptions) {
    this.track = o.track
    this.prev = o.prev
    this.curr = o.curr
    this.store = o.store
    this.stageId = o.stageId
    this.fingerprint = o.fingerprint
    this.onTeleport = o.onTeleport
    this.startS = o.track.ps[o.track.startIdx]
    this.length = o.track.closed ? o.track.length : o.track.finishS - this.startS
    const n = Math.max(MIN_CHECKPOINTS, Math.floor(this.length / CHECKPOINT_SPACING))
    this.checkpoints = []
    for (let k = 1; k <= n; k++) this.checkpoints.push((this.length * k) / (n + 1))
  }

  /** Back to the start line and the countdown, with this Stage and car's current best. */
  restart(): void {
    this.phase = 'countdown'
    this.beat = 3
    this.countdownT = 0
    this.time = 0
    this.sinceGo = 0
    this.splits.length = 0
    this.distance = 0
    this.nextCheckpoint = 0
    this.lastProgress = 0
    this.ghost = []
    this.nextSample = 0
    this.result = null
    const rec = this.store.get(this.stageId, this.carId)
    this.best = rec && rec.fingerprint === this.fingerprint ? rec : null
    this.teleport(this.track.startIdx)
    this.resetPhase = 'in'
    this.fade = 0.6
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
    const s = this.curr
    if (this.phase === 'countdown') {
      this.countdownT += dt
      const beatLen = T.countdownBeat
      this.beat = Math.max(0, 3 - Math.floor(this.countdownT / beatLen))
      if (this.countdownT >= 3 * beatLen) this.go()
      return
    }
    this.sinceGo += dt
    if (this.phase === 'crashed') {
      // Stopped where it hit.
      s.vx = s.vz = s.yawRate = 0
      return
    }
    if (this.phase !== 'running') return
    this.time += dt

    // A heavy impact this step (the sim keeps the biggest since it was last cleared) is a Crash.
    if (s.hitImpact > T.crashImpact) {
      this.phase = 'crashed'
      s.vx = s.vz = s.yawRate = 0
      return
    }

    this.recordGhost()
    this.progress()
    if (this.phase !== 'running') return

    // Auto-reset when fallen off or stuck (Time keeps running).
    if (this.resetPhase !== 'drive') return
    this.fallT = !s.onIsland || s.y < s.groundY - 1.5 ? this.fallT + dt : 0
    this.stuckT = c.throttle > 0.5 && s.speed < 1.5 && s.grounded ? this.stuckT + dt : 0
    if (this.fallT > FALL_RESET || this.stuckT > STUCK_RESET || s.y < -40) {
      this.resetPhase = 'out'
      this.pendingIdx = s.trackIdx
    }
  }

  /** Called every rendered frame with real elapsed time: fades for resets. */
  frame(dt: number): void {
    if (this.resetPhase === 'out') {
      this.fade = Math.min(1, this.fade + dt / FADE_OUT)
      if (this.fade >= 1) {
        // Step back a few metres so we never respawn on a ramp lip.
        const n = this.track.n
        const idx = this.track.closed ? (this.pendingIdx - 4 + n) % n : Math.max(0, this.pendingIdx - 4)
        this.teleport(idx)
        this.resetPhase = 'in'
      }
    } else if (this.resetPhase === 'in') {
      this.fade = Math.max(0, this.fade - dt / FADE_IN)
      if (this.fade <= 0) this.resetPhase = 'drive'
    }
  }

  private go(): void {
    this.phase = 'running'
    this.beat = 0
    this.time = 0
    this.sinceGo = 0
    this.recordGhost()
  }

  /** Distance from the start line along the Road (wraps on a closed Stage). */
  private progressOf(s: CarState): number {
    const raw = s.trackS - this.startS
    if (!this.track.closed) return raw
    const L = this.track.length
    return ((raw % L) + L) % L
  }

  /** Checkpoints, distance covered and the finish. */
  private progress(): void {
    const s = this.curr
    const p = this.progressOf(s)
    const near = s.onIsland && !s.offTrack
    const cps = this.checkpoints
    if (near && this.nextCheckpoint < cps.length) {
      const cp = cps[this.nextCheckpoint]
      if (p >= cp && p < cp + CROSS_WINDOW) {
        const bestSplit = this.best?.splits[this.nextCheckpoint]
        this.splits.push({ time: this.time, delta: bestSplit !== undefined ? this.time - bestSplit : null })
        this.nextCheckpoint++
      }
    }
    // Distance covered: only counts while the checkpoints are being passed in order.
    const ceiling = this.nextCheckpoint < cps.length ? cps[this.nextCheckpoint] + CROSS_WINDOW : this.length
    if (p <= ceiling) this.distance = Math.max(this.distance, Math.min(p, this.length))
    if (near && this.nextCheckpoint >= cps.length) {
      const crossed = this.track.closed
        ? this.lastProgress - p > this.length / 2 // wrapped past the start/finish line
        : p >= this.length && p < this.length + CROSS_WINDOW
      if (crossed) this.finish()
    }
    this.lastProgress = p
  }

  private finish(): void {
    this.phase = 'finished'
    this.distance = this.length
    const prevBest = this.best ? this.best.time : null
    const newBest = prevBest === null || this.time < prevBest
    this.result = { time: this.time, best: prevBest, delta: prevBest === null ? null : this.time - prevBest, newBest }
    if (newBest && this.save) {
      this.store.put(this.stageId, this.carId, {
        time: this.time,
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
    if (this.time + 1e-9 < this.nextSample) return
    const s = this.curr
    const r2 = (v: number) => Math.round(v * 100) / 100
    const r3 = (v: number) => Math.round(v * 1000) / 1000
    this.ghost.push(r2(s.x), r2(s.y), r2(s.z), r3(s.heading), r3(s.groundRoll + s.roll), r3(s.groundPitch + s.pitch))
    this.nextSample += 1 / GHOST_RATE
  }

  private teleport(idx: number): void {
    placeCar(this.curr, this.track, idx)
    this.prev.copyFrom(this.curr)
    this.fallT = 0
    this.stuckT = 0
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
