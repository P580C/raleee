/**
 * An AI driver: turns a car's state and the Stage into the same controls a player gives (throttle,
 * brake, steer, handbrake). The car is then stepped by the ordinary car simulation, so Competitors drive
 * with exactly the player's physics (docs/adr/0001).
 *
 *  - Steering: aim at a point ahead along the Road (further ahead the faster it goes), offset to the
 *    side of the Road it has chosen (its lane).
 *  - Speed: look along the Road for the bends ahead, work out the speed each allows from the cornering
 *    limit, and brake in time for the tightest one in reach.
 *  - Skill (0..1): pace (share of the cornering limit used), steadiness, and how often it makes a
 *    mistake (a corner taken too fast for a few seconds: running wide, a spin, sometimes a Crash).
 *  - Traffic: a car closing from behind makes it move to one side and ease off (giving way); a slower car
 *    ahead makes it take the other side if there's room, or wait behind.
 */
import { clamp } from './math'
import type { Track } from './track'
import type { CarState, Controls } from './vehicle'

/** Cornering limit at full pace (m/s²), before Weather; the car really manages a little more. */
const CORNER_ACCEL = 13
/** Braking the AI plans with (m/s²). */
const PLAN_DECEL = 10

export interface DriverSkill {
  /** 0 (slow, error-prone) .. 1 (fast, steady). */
  skill: number
}

/** Another car on the Stage, as the driver sees it. */
export interface Traffic {
  s: CarState
  /** On the Road right now (started and not yet gone after finishing). */
  active: boolean
  /** Stopped for good (Crashed): an obstacle to steer round. */
  stopped: boolean
}

/** Smoothed curvature (1/m) at every Road sample, cached per Track. */
const curvatureCache = new WeakMap<Track, Float32Array>()
function curvatureOf(track: Track): Float32Array {
  let k = curvatureCache.get(track)
  if (k) return k
  const n = track.n
  const raw = new Float32Array(n)
  for (let i = 1; i < n - 1; i++) {
    const a0 = Math.atan2(track.tx[i - 1], track.tz[i - 1])
    const a1 = Math.atan2(track.tx[i + 1], track.tz[i + 1])
    let da = a1 - a0
    if (da > Math.PI) da -= 2 * Math.PI
    if (da < -Math.PI) da += 2 * Math.PI
    const ds = Math.max(0.1, track.ps[i + 1] - track.ps[i - 1])
    raw[i] = Math.abs(da) / ds
  }
  k = new Float32Array(n)
  const W = 4
  for (let i = 0; i < n; i++) {
    let sum = 0
    let cnt = 0
    for (let j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) {
      sum += raw[j]
      cnt++
    }
    k[i] = sum / cnt
  }
  curvatureCache.set(track, k)
  return k
}

/** Index of the Road sample about `ahead` metres past sample `from`. */
function indexAhead(track: Track, from: number, ahead: number): number {
  const n = track.n
  const target = track.ps[from] + ahead
  let i = from
  if (track.closed) {
    let travelled = 0
    while (travelled < ahead) {
      const j = (i + 1) % n
      travelled += Math.max(0.01, track.closed && j === 0 ? 1 : track.ps[j] - track.ps[i])
      i = j
    }
    return i
  }
  while (i < n - 1 && track.ps[i] < target) i++
  return i
}

export class AIDriver {
  /** Side of the Road it aims for (m, + = right of travel). */
  lane = 0
  private mistakeT = 0
  private wobble = 0
  private readonly pace: number
  private readonly mistakeRate: number
  private readonly steadiness: number

  constructor(
    readonly skill: number,
    private readonly rand: () => number,
  ) {
    const k = clamp(skill, 0, 1)
    this.pace = 0.7 + 0.3 * k
    this.mistakeRate = 0.004 + 0.03 * (1 - k)
    this.steadiness = 0.6 + 0.4 * k
    this.wobble = rand() * Math.PI * 2
  }

  /**
   * Decide this step's controls for car `s` on `track` (with Weather grip `grip`), seeing `others`.
   * Writes into `out`.
   */
  drive(s: CarState, track: Track, others: readonly Traffic[], dt: number, out: Controls): void {
    const kappa = curvatureOf(track)
    const speed = s.speed
    const half = track.width * 0.5
    const idx = Math.max(0, s.trackIdx)

    // ── Mistakes: now and then a few seconds of overdriving ──
    if (this.mistakeT > 0) this.mistakeT -= dt
    else if (this.rand() < this.mistakeRate * dt) this.mistakeT = 2 + this.rand() * 2
    const overdrive = this.mistakeT > 0 ? 1.4 : 1

    // ── Traffic: give way to a faster car behind, go round a slower one ahead ──
    let wantLane = 0
    let capSpeed = Infinity
    let easeOff = 1
    for (const o of others) {
      if (o.s === s || !o.active) continue
      const gap = o.s.trackS - s.trackS
      const vo = o.stopped ? 0 : o.s.forwardSpeed
      const closing = s.forwardSpeed - vo
      // How far it takes to slow to the other car's speed, plus a gap.
      const stopDist = Math.max(0, (speed * speed - vo * vo) / (2 * PLAN_DECEL)) + 12
      if (gap > 0 && gap < stopDist + 40 && (closing > 1 || o.stopped)) {
        // Catching it (or it's stopped): take the side it isn't on, if there's room.
        const side = o.s.lateral > 0.3 ? -1 : o.s.lateral < -0.3 ? 1 : this.lane >= 0 ? 1 : -1
        // Passing needs a car's width (~3.7 m) between centres plus a gap.
        const passLane = side * Math.min(half - 1.2, 4.6)
        if (Math.abs(passLane - o.s.lateral) > 4) wantLane = passLane
        // Still in line with it and running out of room: slow to its speed.
        // (Still a few metres back, it creeps on so it can steer across into the passing lane.)
        if (Math.abs(s.lateral - o.s.lateral) < 4.2 && gap < stopDist + 4) {
          const creep = gap > 9 ? Math.min(6, gap - 8) : 0
          capSpeed = Math.min(capSpeed, Math.max(0, vo - 1, creep))
        }
      } else if (gap < 0 && gap > -60 && !o.stopped && o.s.forwardSpeed > s.forwardSpeed + 1.5) {
        // Being caught: move over and ease off.
        const side = o.s.lateral > 0.3 ? -1 : 1
        wantLane = side * Math.min(half - 1.5, 4)
        easeOff = 0.75
      }
    }
    this.lane += clamp(wantLane - this.lane, -6 * dt, 6 * dt)

    // ── Steering: aim at a point ahead on its lane ──
    const look = 5 + speed * 0.38
    const ti = indexAhead(track, idx, look)
    this.wobble += dt * 0.7
    const jitter = (1 - this.steadiness) * Math.sin(this.wobble) * 0.8
    const lane = this.lane + jitter
    const tx = track.px[ti] - track.tz[ti] * lane
    const tz = track.pz[ti] + track.tx[ti] * lane
    const fx = Math.sin(s.heading)
    const fz = Math.cos(s.heading)
    const dx = tx - s.x
    const dz = tz - s.z
    const ahead = dx * fx + dz * fz
    const right = dx * -fz + dz * fx
    const ang = Math.atan2(right, Math.max(0.5, ahead))
    out.steer = clamp(ang * 2.6, -1, 1)

    // ── Speed: the slowest bend within braking reach sets the speed now ──
    const aLat = CORNER_ACCEL * this.pace * overdrive * track.weatherGrip
    const reach = (speed * speed) / (2 * PLAN_DECEL) + 25
    let allowed = Infinity
    for (let d = 0; d <= reach; d += 3) {
      const j = indexAhead(track, idx, d)
      const k = kappa[j]
      if (k < 1e-4) continue
      const vc = Math.sqrt(aLat / k)
      const v = Math.sqrt(vc * vc + 2 * PLAN_DECEL * Math.max(0, d - 4))
      if (v < allowed) allowed = v
    }
    allowed = Math.min(allowed, capSpeed)
    // Off the Road: slow down and get back on.
    if (s.offTrack) allowed = Math.min(allowed, 12)

    out.handbrake = false
    if (speed > allowed + 1.5) {
      out.throttle = 0
      out.brake = clamp((speed - allowed) / 6, 0.2, 1)
    } else if (speed < allowed - 0.5) {
      out.throttle = easeOff
      out.brake = 0
    } else {
      out.throttle = 0.45 * easeOff
      out.brake = 0
    }
    // A tight hairpin at speed: a dab of handbrake swings the tail round (only steady drivers time it).
    if (kappa[ti] > 1 / 16 && speed > 12 && Math.abs(ang) > 0.35 && this.steadiness > 0.8) out.handbrake = true
    // Pointing the wrong way (after a spin): turn round slowly.
    if (ahead < 0 && speed < 4) {
      out.throttle = 0.5
      out.brake = 0
    }
  }
}
