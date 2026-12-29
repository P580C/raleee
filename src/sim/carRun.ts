/**
 * The rules that judge one car's run of a Stage, shared by every mode (Time Trial, Championship Rounds):
 * checkpoints passed in order near the Road, the finish only after all of them, a Crash above
 * tuning.crashImpact, and when a car needs an auto-reset (fallen off or stuck). Pure and step-driven.
 */
import { tuning as T } from '../tuning'
import type { Track } from './track'
import type { CarState, Controls } from './vehicle'

/** Checkpoints are spaced about this far apart along the Road (m), at least MIN_CHECKPOINTS per Stage. */
const CHECKPOINT_SPACING = 300
const MIN_CHECKPOINTS = 2
/** A checkpoint (or the finish) only counts when crossed: within this far past it (m). */
const CROSS_WINDOW = 40
const FALL_RESET = 1.0
const STUCK_RESET = 1.5
/** Down on ground this far below the Road (m) for this long (s): rock sides are solid, so there is no way up. */
const PIT_DEPTH = 1.25
const PIT_RESET = 4
/** An auto-reset steps the car back this many Road samples (~m), so it never lands on a ramp lip. */
const RESET_STEP_BACK = 4

/**
 * When a car needs putting back on the Road: fallen off (or below the ground) for a moment, stuck with the
 * throttle held, down in a valley below the Road, or (optionally) far from the Road for a moment.
 */
export class ResetWatch {
  private fallT = 0
  private stuckT = 0
  private farT = 0
  private pitT = 0

  /** `farFrom`: metres from the centreline beyond which the car is put back (Infinity = never). */
  constructor(private readonly farFrom = Infinity) {}

  clear(): void {
    this.fallT = this.stuckT = this.farT = this.pitT = 0
  }

  /** Called every sim step after stepCar; true when the car should be reset now. */
  step(s: CarState, c: Controls, dt: number): boolean {
    this.fallT = !s.onIsland || s.y < s.groundY - 1.5 ? this.fallT + dt : 0
    this.stuckT = c.throttle > 0.5 && s.speed < 1.5 && s.grounded ? this.stuckT + dt : 0
    this.farT = Math.abs(s.lateral) > this.farFrom ? this.farT + dt : 0
    this.pitT = s.grounded && s.belowRoad > PIT_DEPTH ? this.pitT + dt : 0
    if (this.pitT > PIT_RESET || this.fallT > FALL_RESET || this.stuckT > STUCK_RESET || this.farT > FALL_RESET || s.y < -40) {
      this.clear()
      return true
    }
    return false
  }
}

/** A Stage as a course to drive: where the start is, how long it is, where the checkpoints are. */
export class StageCourse {
  /** Distance along the Road of the start line (m). */
  readonly startS: number
  /** Distance from the start line to the finish line (m). */
  readonly length: number
  /** Checkpoint positions: distance from the start line (m), in order. */
  readonly checkpoints: number[]

  constructor(readonly track: Track) {
    this.startS = track.ps[track.startIdx]
    this.length = track.closed ? track.length : track.finishS - this.startS
    const n = Math.max(MIN_CHECKPOINTS, Math.floor(this.length / CHECKPOINT_SPACING))
    this.checkpoints = []
    for (let k = 1; k <= n; k++) this.checkpoints.push((this.length * k) / (n + 1))
  }

  /** Distance from the start line along the Road (wraps on a closed Stage). */
  progressOf(s: CarState): number {
    const raw = s.trackS - this.startS
    if (!this.track.closed) return raw
    const L = this.track.length
    return ((raw % L) + L) % L
  }

  /** Where an auto-reset puts a car that was last near Road sample `idx`. */
  resetIndex(idx: number): number {
    const n = this.track.n
    return this.track.closed ? (idx - RESET_STEP_BACK + n) % n : Math.max(0, idx - RESET_STEP_BACK)
  }
}

export type CarRunState = 'waiting' | 'running' | 'finished' | 'crashed'
/** What happened to the car this step (at most one). */
export type CarRunEvent = 'split' | 'finish' | 'crash' | 'reset' | null

export class CarRun {
  state: CarRunState = 'waiting'
  /** Driving time since the start (s), stopping at the finish. Penalties are separate. */
  time = 0
  /** Penalty seconds (auto-resets in Championship). */
  penalty = 0
  /** Time at each checkpoint passed (s, driving time plus penalties so far), in order. */
  readonly splits: number[] = []
  /** Furthest distance covered along the Stage from the start line (m), passing checkpoints in order. */
  distance = 0
  resets = 0
  /** Road sample to put the car back at after a 'reset' event. */
  resetIdx = 0

  private nextCheckpoint = 0
  private lastProgress = 0
  private readonly watch = new ResetWatch()

  /** `resetPenalty`: seconds added per auto-reset (0 in Time Trial, 5 in Championship). */
  constructor(
    readonly course: StageCourse,
    readonly resetPenalty = 0,
  ) {}

  /** The Time so far: driving time plus penalties. */
  get total(): number {
    return this.time + this.penalty
  }

  start(): void {
    this.state = 'running'
    this.time = 0
    this.penalty = 0
    this.splits.length = 0
    this.distance = 0
    this.resets = 0
    this.nextCheckpoint = 0
    this.lastProgress = 0
    this.watch.clear()
  }

  /** Back to waiting (before the start). */
  clear(): void {
    this.start()
    this.state = 'waiting'
  }

  /** Called after the car was put somewhere new (an auto-reset): the stuck and fall clocks restart. */
  placed(): void {
    this.watch.clear()
  }

  /** Stop the run as a Crash where the car is (a car that hit something hard, or a driver retiring). */
  crash(s: CarState): void {
    this.state = 'crashed'
    s.vx = s.vz = s.yawRate = 0
  }

  /**
   * Called every sim step after stepCar, with that step's controls. `canReset` is false while a reset is
   * already under way (the game is fading out). Returns what happened, if anything.
   */
  step(s: CarState, c: Controls, dt: number, canReset = true): CarRunEvent {
    if (this.state === 'crashed') {
      s.vx = s.vz = s.yawRate = 0
      return null
    }
    if (this.state !== 'running') return null
    this.time += dt
    // A heavy impact (the sim keeps the biggest since it was last cleared) is a Crash.
    if (s.hitImpact > T.crashImpact) {
      this.crash(s)
      return 'crash'
    }
    const ev = this.progress(s)
    if (ev) return ev
    if (!canReset) return null
    if (this.watch.step(s, c, dt)) {
      this.resets++
      this.penalty += this.resetPenalty
      this.resetIdx = this.course.resetIndex(s.trackIdx)
      return 'reset'
    }
    return null
  }

  /** Checkpoints, distance covered and the finish. */
  private progress(s: CarState): CarRunEvent {
    const course = this.course
    const p = course.progressOf(s)
    const near = s.onIsland && !s.offTrack
    const cps = course.checkpoints
    let ev: CarRunEvent = null
    if (near && this.nextCheckpoint < cps.length) {
      const cp = cps[this.nextCheckpoint]
      if (p >= cp && p < cp + CROSS_WINDOW) {
        this.splits.push(this.total)
        this.nextCheckpoint++
        ev = 'split'
      }
    }
    // Distance covered: only counts while the checkpoints are being passed in order.
    const ceiling = this.nextCheckpoint < cps.length ? cps[this.nextCheckpoint] + CROSS_WINDOW : course.length
    if (p <= ceiling) this.distance = Math.max(this.distance, Math.min(p, course.length))
    if (near && this.nextCheckpoint >= cps.length) {
      const crossed = course.track.closed
        ? this.lastProgress - p > course.length / 2 // wrapped past the start/finish line
        : p >= course.length && p < course.length + CROSS_WINDOW
      if (crossed) {
        this.state = 'finished'
        this.distance = course.length
        ev = 'finish'
      }
    }
    this.lastProgress = p
    return ev
  }
}

const FADE_OUT = 0.22
const FADE_IN = 0.3

/** The black fade the player sees around a restart or an auto-reset: out, move the car, back in. */
export class ResetFade {
  /** Opacity of the fade (0..1). */
  fade = 0
  private phase: 'drive' | 'out' | 'in' = 'drive'

  /** A reset or fade is under way (no new auto-reset until it's done). */
  get busy(): boolean {
    return this.phase !== 'drive'
  }

  /** Fade out; `frame` calls back when the screen is dark. */
  out(): void {
    this.phase = 'out'
  }

  /** Fade in from `from` (a restart starts part-dark). */
  in(from: number): void {
    this.phase = 'in'
    this.fade = from
  }

  /** Per rendered frame. `onDark` moves the car once the fade-out is complete. */
  frame(dt: number, onDark: () => void): void {
    if (this.phase === 'out') {
      this.fade = Math.min(1, this.fade + dt / FADE_OUT)
      if (this.fade >= 1) {
        onDark()
        this.phase = 'in'
      }
    } else if (this.phase === 'in') {
      this.fade = Math.max(0, this.fade - dt / FADE_IN)
      if (this.fade <= 0) this.phase = 'drive'
    }
  }
}
