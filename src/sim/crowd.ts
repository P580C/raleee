/**
 * Crowds: spectators standing on the Road who get clear of every car at the last second. They change nothing
 * for the cars (no obstacle, no slowing down), so a run is the same with or without them; and a car never
 * touches one, because anyone the running didn't save is moved out of its way (keepClear).
 *
 * They are painted in the editor (paintCrowd) and stored one by one, as x, z pairs in the Stage's `crowd`.
 *
 * Pure: no three.js. Stepped once per drawn frame, since only what is seen matters.
 */
import { DECK_EDGE } from './ground'
import { circleVsObstacle, obstaclesNear } from './obstacles'
import { makeGroundSample, type Track } from './track'

/** Chance that a Crowd placed on the Road is on it in a given run: otherwise it stands beside it. */
export const SPILL_CHANCE = 0.65

/** Space no person is ever inside, from a car's middle (m): half its length and half its width, and some. */
const CLEAR_AHEAD = 5
const CLEAR_SIDE = 2.6
/** Seconds before a car arrives that people start to run (each their own). */
const REACT_MIN = 0.85
const REACT_MAX = 1.35
/** Speeds (m/s). People are drawn twice life size, so these look about half as fast. */
const RUN_MIN = 7
const RUN_MAX = 14
const WALK = 2.6
/** A car this close moves people however slowly it goes (m). */
const NEAR = 8
/** Cars this close get waved at (m). */
const CHEER = 90
/** Crowds further than this from the camera wait (m). */
const RANGE = 220

/** What people need to know about a car (CarState has it all). */
export interface CrowdCar {
  x: number
  z: number
  heading: number
  vx: number
  vz: number
}

/** Someone's place on the ground, and which way they face there (radians about +y). */
export interface Spot {
  x: number
  z: number
  turn: number
}

export interface Person {
  x: number
  y: number
  z: number
  /** Facing, radians about +y. */
  heading: number
  /** Speed over the ground (m/s). */
  speed: number
  /** Distance run or walked, for the legs (m). */
  stride: number
  /** 0..1, arms up. */
  cheer: number
  /** Standing on the Road in this run, before any car comes. */
  onRoad: boolean
}

interface Mind extends Person {
  /** Where the editor put them, and where they stand in this run. */
  placed: Spot
  homeX: number
  homeZ: number
  placedOnRoad: boolean
  /** Safe places beside the Road, left and right (null: nowhere to stand there). */
  sides: [Spot | null, Spot | null]
  react: number
  vx: number
  vz: number
  /** Running to sides[side] (-1: not running). */
  side: number
  /** Seconds left before they go back. */
  wait: number
  patience: number
  idx: number
}

interface Group {
  x: number
  z: number
  people: Mind[]
}

const g = makeGroundSample()

export class Crowds {
  readonly people: Person[] = []
  private readonly groups: Group[] = []

  /** `crowd`: everyone's x, z. Build it once the Track has its obstacles. */
  constructor(
    private readonly track: Track,
    crowd: readonly number[],
    private readonly rand: () => number = Math.random,
  ) {
    const minds = Array.from({ length: crowd.length >> 1 }, (_, i) => this.person(crowd[i * 2], crowd[i * 2 + 1]))
    this.people.push(...minds)
    for (const c of groupPeople(crowd)) this.groups.push({ x: crowd[c[0] * 2], z: crowd[c[0] * 2 + 1], people: c.map((i) => minds[i]) })
    this.reset()
  }

  /** Everyone back in place for a new run; each Crowd is on the Road with `chance`. */
  reset(chance = SPILL_CHANCE): void {
    for (const c of this.groups) {
      const spilled = this.rand() < chance
      for (const p of c.people) {
        // Not on the Road this time: the nearer side of it.
        const [l, r] = p.sides
        const away = (s: Spot | null) => (s ? Math.hypot(s.x - p.placed.x, s.z - p.placed.z) : Infinity)
        const beside = away(l) < away(r) ? l : r
        const home = p.placedOnRoad && !spilled && beside ? beside : p.placed
        p.onRoad = home === p.placed && p.placedOnRoad
        p.x = p.homeX = home.x
        p.z = p.homeZ = home.z
        p.heading = home.turn
        p.vx = p.vz = p.speed = p.cheer = p.wait = 0
        p.side = -1
        this.stand(p)
      }
    }
  }

  /** Move everyone near (fx, fz) on by dt seconds. `cars` holds every car on the Road. */
  update(dt: number, cars: readonly CrowdCar[], fx: number, fz: number): void {
    for (const c of this.groups) {
      if (Math.abs(c.x - fx) > RANGE || Math.abs(c.z - fz) > RANGE) continue
      for (const p of c.people) this.step(p, dt, cars)
      this.spread(c.people, dt)
      for (const p of c.people) {
        this.keepClear(p, cars)
        this.stand(p)
      }
    }
  }

  private person(x: number, z: number): Mind {
    const t = this.track
    t.query(x, z, -1, g)
    const { idx, height, offDist } = g
    const half = t.width / 2
    // Watching for the cars coming.
    const s: Spot = { x, z, turn: t.headingAt(idx) + Math.PI + (this.rand() - 0.5) * 1.2 }
    /** A place to stand beside the Road: level with it, off every bit of it and clear of Scenery. */
    const beside = (way: number): Spot | null => {
      const extra = this.rand() * 2.5
      for (const off of [1.6 + extra, 1.2, 2.4, 4]) {
        const x = t.px[idx] - t.tz[idx] * way * (half + off) + (this.rand() - 0.5) * 2
        const z = t.pz[idx] + t.tx[idx] * way * (half + off) + (this.rand() - 0.5) * 2
        if (Math.abs(this.height(x, z, idx) - height) > 0.8 || g.offDist < 0.6) continue
        if (obstaclesNear(t.obstacles, x, z).some((o) => circleVsObstacle(x, z, 0.7, o))) continue
        // Facing back across the Road.
        return { x, z, turn: Math.atan2(t.tz[idx] * way, -t.tx[idx] * way) }
      }
      return null
    }
    return {
      x, y: height, z, heading: s.turn, speed: 0, stride: this.rand() * 3, cheer: 0,
      onRoad: false, placed: s, homeX: x, homeZ: z, placedOnRoad: offDist < 0.5, sides: [beside(-1), beside(1)],
      react: REACT_MIN + this.rand() * (REACT_MAX - REACT_MIN), vx: 0, vz: 0, side: -1, wait: 0, patience: 2.5 + this.rand() * 2.5, idx,
    }
  }

  private step(p: Mind, dt: number, cars: readonly CrowdCar[]): void {
    // The car that gets here first, if any is coming.
    let soon = Infinity
    let across = 0
    let threat: CrowdCar | null = null
    let look: CrowdCar | null = null
    let lookD = CHEER
    for (const c of cars) {
      const dx = p.x - c.x
      const dz = p.z - c.z
      const d = Math.hypot(dx, dz)
      if (d < lookD) {
        lookD = d
        look = c
      }
      const v = Math.hypot(c.vx, c.vz)
      const fx = v > 1 ? c.vx / v : Math.sin(c.heading)
      const fz = v > 1 ? c.vz / v : Math.cos(c.heading)
      const along = dx * fx + dz * fz
      const side = dz * fx - dx * fz // positive: to the right of where it's going
      const t = d < NEAR ? 0 : v > 1 && along > 0 ? (along - CLEAR_AHEAD) / v : Infinity
      // On the Road anyone near its line runs; beside it, only those a car is really heading for.
      if (Math.abs(side) > (p.onRoad ? this.track.width : CLEAR_SIDE + 1)) continue
      if (t < soon) {
        soon = Math.max(0, t)
        across = side
        threat = c
      }
    }

    const safe = p.side >= 0 ? p.sides[p.side] : null
    const toGo = safe ? Math.hypot(safe.x - p.x, safe.z - p.z) : 0
    // Far enough across that the last second is too late: go a little sooner.
    const far = this.track.width / 2 / RUN_MAX + 0.3
    let tx = p.homeX
    let tz = p.homeZ
    let speed = WALK
    if (threat && soon < Math.max(p.react, far)) {
      p.wait = p.patience
      if (p.side < 0 && p.onRoad) p.side = this.chooseSide(p, threat, across)
      const goal = p.side >= 0 ? p.sides[p.side] : null
      const v = Math.hypot(threat.vx, threat.vz)
      if (Math.abs(across) < CLEAR_SIDE + 0.8 && (soon < 0.35 || !goal)) {
        // Right in front of it: straight out of its way.
        const w = across < 0 ? -1 : 1
        const fx = v > 1 ? threat.vx / v : Math.sin(threat.heading)
        const fz = v > 1 ? threat.vz / v : Math.cos(threat.heading)
        tx = p.x - fz * w * 4
        tz = p.z + fx * w * 4
        speed = RUN_MAX
      } else if (goal) {
        tx = goal.x
        tz = goal.z
        speed = Math.max(RUN_MIN, Math.min(RUN_MAX, Math.hypot(tx - p.x, tz - p.z) / Math.max(0.1, soon * 0.75)))
      } else {
        tx = p.x
        tz = p.z
      }
    } else if (p.wait > 0) {
      p.wait -= dt
      if (safe && toGo > 0.3) {
        // Finish getting off the Road.
        tx = safe.x
        tz = safe.z
        speed = RUN_MIN
      } else {
        tx = p.x
        tz = p.z
      }
    } else p.side = -1

    const dx = tx - p.x
    const dz = tz - p.z
    const d = Math.hypot(dx, dz)
    const v = d < 0.15 ? 0 : Math.min(speed, d / Math.max(dt, 0.02))
    const k = 1 - Math.exp(-14 * dt)
    p.vx += ((d > 0 ? dx / d : 0) * v - p.vx) * k
    p.vz += ((d > 0 ? dz / d : 0) * v - p.vz) * k
    p.x += p.vx * dt
    p.z += p.vz * dt
    p.speed = Math.hypot(p.vx, p.vz)
    p.stride += p.speed * dt

    const moving = p.speed > 0.8
    const want = moving ? Math.atan2(p.vx, p.vz) : look ? Math.atan2(look.x - p.x, look.z - p.z) : p.heading
    const turn = Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading))
    p.heading += turn * (1 - Math.exp(-(moving ? 16 : 5) * dt))
    p.cheer += ((look && !moving ? 1 : 0) - p.cheer) * (1 - Math.exp(-6 * dt))
  }

  /** The side of the Road away from the car's line, or the nearer one when it's coming straight at them. */
  private chooseSide(p: Mind, c: CrowdCar, across: number): number {
    const t = this.track
    const [l, r] = p.sides
    if (!l || !r) return l ? 0 : r ? 1 : -1
    if (Math.abs(across) < 0.8) return Math.hypot(l.x - p.x, l.z - p.z) < Math.hypot(r.x - p.x, r.z - p.z) ? 0 : 1
    // A car coming the wrong way has its right on the Road's left.
    const withRoad = c.vx * t.tx[p.idx] + c.vz * t.tz[p.idx] >= 0
    return across > 0 === withRoad ? 1 : 0
  }

  /** People don't stand inside each other. */
  private spread(people: Mind[], dt: number): void {
    for (let i = 0; i < people.length; i++) {
      for (let j = i + 1; j < people.length; j++) {
        const a = people[i]
        const b = people[j]
        const dx = b.x - a.x
        const dz = b.z - a.z
        const d = Math.hypot(dx, dz)
        if (d > 1.2 || d < 1e-6) continue
        const push = ((1.2 - d) * Math.min(1, dt * 8)) / 2 / d
        a.x -= dx * push
        a.z -= dz * push
        b.x += dx * push
        b.z += dz * push
      }
    }
  }

  /** The promise: whatever the running came to, nobody is where a car is. */
  private keepClear(p: Mind, cars: readonly CrowdCar[]): void {
    let wx = 0
    let wz = 0
    // Out sideways from the first car, and on until clear of them all.
    for (let k = 0; k < 200; k++) {
      const c = cars.find((o) => touches(p, o))
      if (!c) return
      if (!wx && !wz) {
        const right = (p.z - c.z) * Math.sin(c.heading) - (p.x - c.x) * Math.cos(c.heading) >= 0 ? 1 : -1
        wx = -Math.cos(c.heading) * right
        wz = Math.sin(c.heading) * right
      }
      p.x += wx * 0.2
      p.z += wz * 0.2
    }
  }

  /** Feet on the ground. */
  private stand(p: Mind): void {
    p.y = this.height(p.x, p.z, p.idx)
    p.idx = g.idx
  }

  private height(x: number, z: number, hint: number): number {
    this.track.query(x, z, hint, g)
    return g.offDist <= DECK_EDGE ? g.height : (this.track.ground?.heightAt(x, z) ?? g.height)
  }
}

/** Is this person where the car is (with a little room to spare)? */
export function touches(p: { x: number; z: number }, c: CrowdCar): boolean {
  const s = Math.sin(c.heading)
  const k = Math.cos(c.heading)
  const dx = p.x - c.x
  const dz = p.z - c.z
  return Math.abs(dx * s + dz * k) < CLEAR_AHEAD && Math.abs(dz * s - dx * k) < CLEAR_SIDE
}

// ── Painting ───────────────────────────────────────────

/** Most people a Stage can hold. */
export const MOST_PEOPLE = 400
/** People stand about this far apart (m), and never closer than CLOSEST. */
const PEOPLE_GAP = 2.4
const CLOSEST = 1.5
/** Within this of each other (m) people belong together, up to a Crowd this far across. */
const TOGETHER = 6
const CROWD_REACH = 18

/** 0..1, always the same for the same three whole numbers. */
export function hash(i: number, j: number, k: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(k, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * Stand people under a round brush. Their places are fixed in the world, so going over the same ground again
 * adds nobody. Returns the same list when there is nobody to add.
 */
export function paintCrowd(crowd: number[], x: number, z: number, r: number): number[] {
  const out = [...crowd]
  const cell = PEOPLE_GAP
  for (let j = Math.floor((z - r) / cell); j <= Math.floor((z + r) / cell); j++) {
    for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) {
      if (hash(i, j, 0) > 0.8) continue // a few gaps, so it isn't a parade
      const px = Math.round((i + 0.15 + hash(i, j, 1) * 0.7) * cell * 10) / 10
      const pz = Math.round((j + 0.15 + hash(i, j, 2) * 0.7) * cell * 10) / 10
      if (Math.hypot(px - x, pz - z) > r || out.length >= MOST_PEOPLE * 2) continue
      let free = true
      for (let k = 0; free && k < out.length; k += 2) free = Math.hypot(out[k] - px, out[k + 1] - pz) >= CLOSEST
      if (free) out.push(px, pz)
    }
  }
  return out.length === crowd.length ? crowd : out
}

/** Take away everyone under a round brush. Returns the same list when there is nobody there. */
export function eraseCrowd(crowd: number[], x: number, z: number, r: number): number[] {
  const keep = (i: number) => Math.hypot(crowd[i - (i % 2)] - x, crowd[i - (i % 2) + 1] - z) > r
  const out = crowd.filter((_, i) => keep(i))
  return out.length === crowd.length ? crowd : out
}

/** A pasted Stage's Crowds, or undefined if there are none worth reading. */
export function readCrowd(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length % 2 || v.length > MOST_PEOPLE * 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined
  return v as number[]
}

/** Split everyone into Crowds that stand together (indexes): a long painted line becomes several. */
export function groupPeople(crowd: readonly number[]): number[][] {
  const left = new Set(Array.from({ length: crowd.length >> 1 }, (_, i) => i))
  const apart = (a: number, b: number) => Math.hypot(crowd[a * 2] - crowd[b * 2], crowd[a * 2 + 1] - crowd[b * 2 + 1])
  const out: number[][] = []
  for (const first of left) {
    left.delete(first)
    const group = [first]
    for (const a of group) {
      for (const b of left) {
        if (apart(a, b) > TOGETHER || apart(first, b) > CROWD_REACH) continue
        left.delete(b)
        group.push(b)
      }
    }
    out.push(group)
  }
  return out
}
