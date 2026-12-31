/**
 * Swarm generators: walking, rolling machines that drive a loop of their own beside the Road, climb the steps
 * of shaped ground, and stop now and then to open their hatch, ready to deploy.
 *
 * The whole loop is worked out when the Stage is built (planPatrol) and played back by time, so a machine does
 * exactly the same thing in every run, costs next to nothing per step, and never comes onto the Road. Cars hit
 * it like any Scenery (Track.movers). Pure: no three.js. The shape is src/assets/recipes/swarmGenerator.ts.
 */
import { seeded } from '../assets/kit'
import { groundHeight, LEVEL } from './ground'
import { circleVsObstacle, makeObstacle, type Obstacle } from './obstacles'
import { makeGroundSample, type Track } from './track'

/** From the middle of the machine to each foot, corner to corner (m). The feet stand at the corners of a square. */
export const FOOT_REACH = 4.24
/** Room it needs all round, wheels and all (m). */
export const MACHINE_RADIUS = 5.2
/** Its feet keep this far from the Road's edge (m), and it stays this near the Road's middle. */
const ROAD_ROOM = 1
const FURTHEST = 40
/** Speed on the flat (m/s), and the fastest a foot goes up or down a step. */
const SPEED = 3.2
const FOOT_SPEED = 1.9
const ACCEL = 1.8
/** Feet start to rise this far before a step (m). */
const LIFT_EARLY = 1.2
/** Most its feet can differ in height (m): one step of shaped ground, and a bit for a slope. */
const MOST_SPREAD = LEVEL + 0.4
/** How far the ground under its middle may stand above its average foot (m). */
const BELLY = 0.8
/** Seconds stopped with the hatch open for some of it. */
const STOP = 6
/** Stored poses per second. */
const RATE = 20
/** Distance between checked points of a loop (m). */
const DS = 0.25

/** Values stored for each pose. */
export const POSE = { x: 0, z: 1, travel: 2, y: 3, foot: 4, rolled: 8, hatch: 9, leanF: 10, leanR: 11, crouch: 12, size: 13 } as const

export interface Patrol {
  /** Seconds round the loop. */
  duration: number
  /** Poses (POSE.size numbers each); the last is the first again, a full turn on. */
  poses: Float32Array
  /** Added to the way it is going for the way it faces: it keeps the turn it was placed with. */
  facing: number
  /** The loop, as x, z pairs about 2 m apart. Empty when there is no room to drive. */
  route: number[]
  /** Metres climbed round the loop. */
  climb: number
}

interface Loop {
  x: Float64Array
  z: Float64Array
  /** Way it is going at each point (radians, never wrapping), with one more for the end. */
  travel: Float64Array
  n: number
}

const g = makeGroundSample()
const TAU = Math.PI * 2

/** A smooth closed loop starting at (x, z) in direction `a`, bending to one side, as evenly spaced points. */
function makeLoop(x: number, z: number, a: number, side: number, radius: number, rand: () => number): Loop {
  const corners = 8
  const out = Array.from({ length: corners }, () => 0.72 + rand() * 0.56)
  // The corners either side of the start match, so it sets off the way it faces.
  out[0] = 1
  out[corners - 1] = out[1]
  const cx = x + Math.cos(a) * radius * side
  const cz = z - Math.sin(a) * radius * side
  const px: number[] = []
  const pz: number[] = []
  for (let k = 0; k < corners; k++) {
    const t = (k / corners) * TAU
    const across = -Math.cos(t) * radius * out[k] * side
    const along = Math.sin(t) * radius * out[k]
    px.push(cx + Math.cos(a) * across + Math.sin(a) * along)
    pz.push(cz - Math.sin(a) * across + Math.cos(a) * along)
  }
  // Catmull-Rom, finely, then evenly spaced.
  const fx: number[] = []
  const fz: number[] = []
  const FINE = 40
  const spline = (p: number[], k: number, t: number) => {
    const [p0, p1, p2, p3] = [p[(k + corners - 1) % corners], p[k], p[(k + 1) % corners], p[(k + 2) % corners]]
    return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t)
  }
  for (let k = 0; k < corners; k++) for (let i = 0; i < FINE; i++) {
    fx.push(spline(px, k, i / FINE))
    fz.push(spline(pz, k, i / FINE))
  }
  const m = fx.length
  const far = [0]
  for (let i = 0; i < m; i++) far.push(far[i] + Math.hypot(fx[(i + 1) % m] - fx[i], fz[(i + 1) % m] - fz[i]))
  const n = Math.round(far[m] / DS)
  const loop: Loop = { x: new Float64Array(n), z: new Float64Array(n), travel: new Float64Array(n + 1), n }
  for (let i = 0, k = 0; i < n; i++) {
    const s = (i / n) * far[m]
    while (far[k + 1] < s) k++
    const t = (s - far[k]) / (far[k + 1] - far[k] || 1)
    loop.x[i] = fx[k] + (fx[(k + 1) % m] - fx[k]) * t
    loop.z[i] = fz[k] + (fz[(k + 1) % m] - fz[k]) * t
  }
  for (let i = 0; i <= n; i++) {
    const p = (i + n - 1) % n
    const q = (i + 1) % n
    const h = Math.atan2(loop.x[q] - loop.x[p], loop.z[q] - loop.z[p])
    loop.travel[i] = i ? loop.travel[i - 1] + wrap(h - loop.travel[i - 1]) : h
  }
  return loop
}

const wrap = (a: number) => a - Math.round(a / TAU) * TAU

/** World place of foot k of a machine at (x, z) facing `yaw`. */
const footX = (x: number, yaw: number, k: number) => x + Math.sin(yaw + Math.PI / 4 + (k * Math.PI) / 2) * FOOT_REACH
const footZ = (z: number, yaw: number, k: number) => z + Math.cos(yaw + Math.PI / 4 + (k * Math.PI) / 2) * FOOT_REACH

/** Nothing to bump into with its middle at (x, z). */
function clearAt(track: Track, x: number, z: number, solid: readonly Obstacle[], keepOff: readonly number[]): boolean {
  track.query(x, z, -1, g)
  if (g.offDist < MACHINE_RADIUS + ROAD_ROOM || Math.abs(g.lateral) > FURTHEST) return false
  for (const o of solid) if (circleVsObstacle(x, z, MACHINE_RADIUS + 0.5, o)) return false
  for (let i = 0; i < keepOff.length; i += 3) if (Math.hypot(keepOff[i] - x, keepOff[i + 1] - z) < MACHINE_RADIUS + keepOff[i + 2]) return false
  return true
}

/** Highest of the values within `r` places round a loop, then evened out over the same distance: never below the values. */
function liftOver(v: Float64Array, r: number): Float64Array {
  const n = v.length
  const top = new Float64Array(n)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let m = -Infinity
    for (let k = -r; k <= r; k++) m = Math.max(m, v[(i + k + n * 2) % n])
    top[i] = m
  }
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let k = -r; k <= r; k++) sum += top[(i + k + n * 2) % n]
    out[i] = sum / (2 * r + 1)
  }
  return out
}

/** Heights of its four feet and its middle all round a loop, or null where it can't stand. */
function footing(track: Track, loop: Loop, facing: number): { feet: Float64Array[]; y: Float64Array } | null {
  const { n } = loop
  const r = Math.min(Math.round(LIFT_EARLY / DS), Math.floor(n / 4))
  const middle = new Float64Array(n)
  const raw = [0, 1, 2, 3].map(() => new Float64Array(n))
  for (let i = 0; i < n; i++) {
    middle[i] = groundHeight(track, loop.x[i], loop.z[i], g)
    const yaw = loop.travel[i] + facing
    for (let k = 0; k < 4; k++) raw[k][i] = groundHeight(track, footX(loop.x[i], yaw, k), footZ(loop.z[i], yaw, k), g)
  }
  const feet = raw.map((v) => liftOver(v, r))
  const belly = liftOver(middle, r)
  const y = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [feet[0][i], feet[1][i], feet[2][i], feet[3][i]]
    if (Math.max(a, b, c, d) - Math.min(a, b, c, d) > MOST_SPREAD) return null
    const mean = (a + b + c + d) / 4
    y[i] = Math.max(mean, belly[i] - BELLY)
    if (y[i] - Math.min(a, b, c, d) > MOST_SPREAD * 0.75) return null
  }
  return { feet, y }
}

/**
 * Work out a machine's loop from where it was placed (`turn` in radians). `solid` is everything it must keep
 * clear of, and `keepOff` round places to avoid (x, z, radius triples: Crowds and other machines' loops). It
 * prefers a long loop with steps to climb; with no room for any, it stands where it is.
 */
export function planPatrol(track: Track, x: number, z: number, turn: number, solid: readonly Obstacle[], keepOff: readonly number[] = []): Patrol {
  const rand = seeded(Math.round(x * 100) * 31 + Math.round(z * 100))
  const near = solid.filter((o) => Math.hypot(o.cx - x, o.cz - z) < o.r + 70)
  let best: { loop: Loop; ground: NonNullable<ReturnType<typeof footing>>; facing: number; climb: number } | null = null
  let bestScore = 0
  if (clearAt(track, x, z, near, keepOff)) {
    // Straight ahead first; its wheels swivel, so it can set off any other way and still face as placed.
    for (const off of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const facing = (-off * Math.PI) / 4
      for (const radius of [19, 15, 11, 8, 5.5]) {
        for (const side of [1, -1]) {
          for (let shape = 0; shape < 4; shape++) {
            const loop = makeLoop(x, z, turn - facing, side, radius, rand)
            let clear = true
            for (let i = 0; clear && i < loop.n; i += 3) clear = clearAt(track, loop.x[i], loop.z[i], near, keepOff)
            const ground = clear ? footing(track, loop, facing) : null
            if (!ground) continue
            let climb = 0
            for (let i = 0; i < loop.n; i++) climb += Math.max(0, ground.y[(i + 1) % loop.n] - ground.y[i])
            const score = Math.min(1, (loop.n * DS) / 110) + Math.min(3, Math.floor(climb / (LEVEL * 0.9))) * 0.5
            if (score <= bestScore) continue
            bestScore = score
            best = { loop, ground, facing, climb }
          }
        }
      }
      // Any good loop straight ahead beats a slightly better one sideways.
      if (bestScore > (track.ground ? 1 : 0.4)) break
    }
  }
  return best ? drive(best.loop, best.ground, best.facing, best.climb) : stand(track, x, z, turn)
}

/** How far the hatch is open, `t` seconds into a stop. */
function hatchAt(t: number): number {
  const ease = (v: number) => {
    const c = Math.max(0, Math.min(1, v))
    return c * c * (3 - 2 * c)
  }
  return ease((t - 0.8) / 0.9) * (1 - ease((t - STOP + 1.4) / 0.8))
}
/** It settles on its legs before the hatch opens, and rises again after. */
const crouchAt = (t: number) => Math.max(0, Math.min(1, t / 0.7, (STOP - t) / 0.6))

function stand(track: Track, x: number, z: number, turn: number): Patrol {
  const duration = STOP + 8
  const n = Math.round(duration * RATE)
  const poses = new Float32Array((n + 1) * POSE.size)
  const feet = [0, 1, 2, 3].map((k) => groundHeight(track, footX(x, turn, k), footZ(z, turn, k), g))
  const y = Math.max(feet.reduce((a, b) => a + b) / 4, groundHeight(track, x, z, g) - BELLY)
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * duration
    const stop = t < STOP
    poses.set([x, z, turn, y, ...feet, 0, stop ? hatchAt(t) : 0, 0, 0, stop ? crouchAt(t) : 0], i * POSE.size)
  }
  return { duration, poses, facing: 0, route: [], climb: 0 }
}

function drive(loop: Loop, ground: { feet: Float64Array[]; y: Float64Array }, facing: number, climb: number): Patrol {
  const { n } = loop
  const { feet, y } = ground
  // Fastest at each point: slower while any foot is going up or down.
  const v = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    let steep = 0
    for (const f of feet) steep = Math.max(steep, Math.abs(f[(i + 1) % n] - f[i]) / DS)
    v[i] = Math.min(SPEED, FOOT_SPEED / Math.max(steep, 1e-6))
  }
  // Stopped at the start and half way round; no sudden starts or stops between.
  const half = n >> 1
  v[0] = v[half] = v[n] = 0
  for (let i = 1; i <= n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * ACCEL * DS))
  for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * ACCEL * DS))
  /** When it reaches each point (having waited at the ones where it stops). */
  const at = new Float64Array(n + 1)
  let t = STOP
  for (let i = 0; i < n; i++) {
    t += (2 * DS) / (v[i] + v[i + 1]) + (i === half ? STOP : 0)
    at[i + 1] = t
  }
  const duration = t
  const count = Math.round(duration * RATE)
  const poses = new Float32Array((count + 1) * POSE.size)
  const put = (i: number, field: number, value: number) => (poses[i * POSE.size + field] = value)
  for (let i = 0, k = 0; i <= count; i++) {
    const now = (i / count) * duration
    while (k < n - 1 && at[k + 1] <= now) k++
    // Seconds into a stop, if at one; then how far on to the next point.
    const from = k === 0 ? 0 : at[k]
    const wait = k === 0 || k === half ? STOP : 0
    const into = now - from
    const move = Math.max(0, into - wait)
    const span = at[k + 1] - from - wait
    // Speed changes evenly between two points.
    const accel = (v[k + 1] - v[k]) / span
    const f = Math.max(0, Math.min(1, (v[k] * move + (accel * move * move) / 2) / DS))
    const q = (k + 1) % n
    const mix = (a: Float64Array) => a[k] + (a[q] - a[k]) * f
    put(i, POSE.x, mix(loop.x))
    put(i, POSE.z, mix(loop.z))
    put(i, POSE.travel, loop.travel[k] + (loop.travel[k + 1] - loop.travel[k]) * f)
    put(i, POSE.y, mix(y))
    feet.forEach((h, j) => put(i, POSE.foot + j, mix(h)))
    put(i, POSE.rolled, (k + f) * DS)
    if (into < wait) {
      put(i, POSE.hatch, hatchAt(into))
      put(i, POSE.crouch, crouchAt(into))
    }
  }
  lean(poses, count)
  const route: number[] = []
  for (let i = 0; i < n; i += Math.round(2 / DS)) route.push(loop.x[i], loop.z[i])
  return { duration, poses, facing, route, climb }
}

/** Its heavy body leans against speeding up, slowing down and turning, late and softly. */
function lean(poses: Float32Array, count: number): void {
  const S = POSE.size
  const val = (i: number, f: number) => poses[((i + count) % count) * S + f]
  const speed = (i: number) => Math.hypot(val(i + 1, POSE.x) - val(i, POSE.x), val(i + 1, POSE.z) - val(i, POSE.z)) * RATE
  const want = [new Float64Array(count), new Float64Array(count)]
  for (let i = 0; i < count; i++) {
    want[0][i] = Math.max(-0.09, Math.min(0.09, -(speed(i) - speed(i - 1)) * RATE * 0.045))
    want[1][i] = Math.max(-0.07, Math.min(0.07, wrap(val(i + 1, POSE.travel) - val(i, POSE.travel)) * RATE * speed(i) * 0.05))
  }
  const REACH = Math.round(RATE * 0.4)
  want.forEach((w, f) => {
    for (let i = 0; i <= count; i++) {
      let sum = 0
      for (let k = -2 * REACH; k <= 0; k++) sum += w[(i + k + count * 2) % count]
      poses[i * S + POSE.leanF + f] = sum / (2 * REACH + 1)
    }
  })
}

/** The pose `t` seconds into its loop (any time from 0 on), into `out` (POSE). */
export function poseAt(p: Patrol, t: number, out: Float32Array): void {
  const S = POSE.size
  const last = p.poses.length / S - 1
  const at = ((t % p.duration) / p.duration) * last
  const i = Math.min(last - 1, Math.floor(at))
  const f = at - i
  for (let k = 0; k < S; k++) {
    const a = p.poses[i * S + k]
    out[k] = a + (p.poses[(i + 1) * S + k] - a) * f
  }
}

const now = new Float32Array(POSE.size)

/** Every machine on a Stage: one clock, and something to hit for each (Track.movers). */
export class SwarmGenerators {
  readonly solids: Obstacle[]
  /** Seconds since the run began. */
  t = 0
  private readonly outline: Float64Array
  private readonly height: number

  /** `solid`: what a car hits, about the machine's middle. */
  constructor(readonly patrols: readonly Patrol[], solid: { outline: Float64Array; top: number }) {
    this.outline = solid.outline
    this.height = solid.top
    this.solids = patrols.map(() => makeObstacle(solid.outline, solid.top, 0, 0, 0, 0))
    this.reset()
  }

  reset(): void {
    this.t = 0
    this.step(0)
  }

  step(dt: number): void {
    this.t += dt
    for (let i = 0; i < this.patrols.length; i++) {
      const p = this.patrols[i]
      const o = this.solids[i]
      poseAt(p, this.t, now)
      const yaw = now[POSE.travel] + p.facing
      const c = Math.cos(yaw)
      const s = Math.sin(yaw)
      const x = now[POSE.x]
      const z = now[POSE.z]
      for (let k = 0; k < o.n; k++) {
        const lx = this.outline[k * 2]
        const lz = this.outline[k * 2 + 1]
        o.pts[k * 2] = x + lx * c + lz * s
        o.pts[k * 2 + 1] = z - lx * s + lz * c
      }
      o.cx = x
      o.cz = z
      o.base = Math.min(now[POSE.foot], now[POSE.foot + 1], now[POSE.foot + 2], now[POSE.foot + 3])
      o.top = now[POSE.y] + this.height
    }
  }
}
