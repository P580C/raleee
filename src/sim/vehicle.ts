/**
 * Arcade rally car: 2D one-track model for the main dynamics, plus a 1D vertical
 * model for jumps and damped springs for the visual body motion.
 *
 * Pure and deterministic: no three.js, no Date/random, no allocation per step.
 *
 * Conventions (world): y is up, the car's forward is (sin h, cos h) in (x, z),
 * its right is (-cos h, sin h). Positive yawRate = turning right, which
 * DEcreases heading. Positive steer = right. Positive slip angle (β) = the car
 * is moving to the right of where its nose points.
 */
import { inPuddle } from './puddles'
import { circleVsObstacle, contact, obstaclesNear, type Obstacle } from './obstacles'
import { tuning as T } from '../tuning'
import { clamp, moveTowards, smoothstep, wrapAngle } from './math'
import { makeGroundSample, Track } from './track'

export const G = 9.81
export const SIM_HZ = 120
export const SIM_DT = 1 / SIM_HZ

export interface Controls {
  /** 0..1 */
  throttle: number
  /** -1 (left) .. 1 (right) */
  steer: number
  handbrake: boolean
  /** 0..1 footbrake. Overrides throttle. Held at (near) standstill it drives backwards. */
  brake: number
}

/**
 * Per-car changes to how a car drives (Damage and Failures in Championship). All 1 / 0 = an undamaged car,
 * which drives exactly as without them.
 */
export interface DriveMods {
  /** Engine power multiplier. */
  power: number
  /** Top speed multiplier. */
  topSpeed: number
  /** Tyre grip multiplier (on top of Weather). */
  grip: number
  /** Steady steering bias (-1..1 of full lock; + = right): a pull to one side. */
  pull: number
  /** Steering response multiplier. */
  steerRate: number
  /** Gear the gearbox is stuck in (1..5), or 0 when it shifts normally. */
  stuckGear: number
}

export const NEUTRAL_MODS: Readonly<DriveMods> = Object.freeze({ power: 1, topSpeed: 1, grip: 1, pull: 0, steerRate: 1, stuckGear: 0 })

/** Hidden 5-speed automatic: each gear's top as a share of top speed. Shifting changes nothing in normal
 *  driving (the drive curve is the same); it's there for the stuck-gear Failure and, later, engine sound. */
export const GEAR_TOPS = [0.24, 0.42, 0.6, 0.8, 1.0]

/** The gear the automatic would be in at `speed` (1..5). */
export function gearFor(speed: number): number {
  for (let i = 0; i < GEAR_TOPS.length; i++) if (speed < GEAR_TOPS[i] * T.topSpeed * 0.97) return i + 1
  return GEAR_TOPS.length
}

/** Remember the biggest impact this step and the direction it pushed the car (for Damage zones). */
function noteHit(s: CarState, impact: number, nx: number, nz: number): void {
  if (impact <= s.stepHit) return
  s.stepHit = impact
  s.stepHitX = nx
  s.stepHitZ = nz
}

export class CarState {
  x = 0
  z = 0
  heading = 0
  vx = 0
  vz = 0
  yawRate = 0

  y = 0
  vy = 0
  grounded = true
  groundY = 0
  airTime = 0
  onIsland = true
  /** How far the ground here lies below the nearest Road (m): in a valley the car can't climb out of. */
  belowRoad = 0

  /** Smoothed steering input, -1..1. */
  steerInput = 0
  /** How fast the direction of travel is turning (rad/s, right-positive). */
  pathRate = 0
  /** Drift: direction (-1 left, 0 none, 1 right), strength 0..1, and the line's turn rate (rad/s). */
  driftDir = 0
  driftAmt = 0
  driftRate = 0
  /** Recent hard steering, decaying; used to detect the scandi flick. */
  flickMem = 0
  steerAngle = 0
  spinFront = 0
  spinRear = 0

  // visual suspension (body relative to wheels)
  roll = 0
  rollVel = 0
  pitch = 0
  pitchVel = 0
  heave = 0
  heaveVel = 0
  // chassis orientation from the ground under the wheels
  groundPitch = 0
  groundRoll = 0
  // filtered body-frame accelerations (m/s²)
  axF = 0
  ayF = 0

  speed = 0
  forwardSpeed = 0
  slipAngle = 0
  wheelsOnGrass = 0
  trackIdx = -1
  trackS = 0
  lateral = 0
  /** Biggest landing impact (m/s) since last cleared by the game. */
  landImpact = 0
  /** Biggest obstacle hit (closing speed, m/s) since last cleared by the game. */
  hitImpact = 0
  /** Driving backwards (brake held at standstill). */
  reversing = false
  /** Off the track (half or more of the car off the road): braked down to `offTarget`. */
  offTrack = false
  offTarget = 0
  /** Brake lamps: 0..1 (footbrake while not reversing, or handbrake). */
  brakeLamp = 0
  /** Skid strength for the tyre marks, 0..1, front and rear axle. */
  skidF = 0
  skidR = 0
  /** Gear the hidden gearbox is in (1..5). */
  gear = 1
  /** Biggest impact this step (closing speed, m/s; 0 = none) and the direction it pushed the car. */
  stepHit = 0
  stepHitX = 0
  stepHitZ = 0
  /** Landing impact this step (m/s; 0 = none). */
  stepLand = 0
  /** Ground height under each wheel: FL, FR, RL, RR. */
  readonly wheelH = new Float64Array(4)
  /** How loose the ground under each wheel is, 0 (tarmac) .. 1 (dirt, sand, Off-road). */
  readonly wheelLoose = new Float64Array(4)
  /** Off-road (grass) share of that loose ground (for the dust colour), 0 = all road. */
  readonly wheelGrass = new Float64Array(4)
  /** Sand share of that loose ground (for the dust colour). */
  readonly wheelSand = new Float64Array(4)
  /** Dust kicked up by each wheel, 0..1 (visual). Only driven wheels on loose ground make any. */
  readonly dust = new Float64Array(4)
  /** How wet the Road is under each wheel: 0 dry, up to 1 on a wet Road, 2 in a puddle. */
  readonly wheelWet = new Float64Array(4)
  /** Water spray thrown by each wheel, 0..1 (visual). */
  readonly spray = new Float64Array(4)

  copyFrom(o: CarState): void {
    this.x = o.x
    this.z = o.z
    this.heading = o.heading
    this.vx = o.vx
    this.vz = o.vz
    this.yawRate = o.yawRate
    this.y = o.y
    this.vy = o.vy
    this.grounded = o.grounded
    this.groundY = o.groundY
    this.airTime = o.airTime
    this.onIsland = o.onIsland
    this.belowRoad = o.belowRoad
    this.steerInput = o.steerInput
    this.pathRate = o.pathRate
    this.driftDir = o.driftDir
    this.driftAmt = o.driftAmt
    this.driftRate = o.driftRate
    this.flickMem = o.flickMem
    this.steerAngle = o.steerAngle
    this.spinFront = o.spinFront
    this.spinRear = o.spinRear
    this.roll = o.roll
    this.rollVel = o.rollVel
    this.pitch = o.pitch
    this.pitchVel = o.pitchVel
    this.heave = o.heave
    this.heaveVel = o.heaveVel
    this.groundPitch = o.groundPitch
    this.groundRoll = o.groundRoll
    this.axF = o.axF
    this.ayF = o.ayF
    this.speed = o.speed
    this.forwardSpeed = o.forwardSpeed
    this.slipAngle = o.slipAngle
    this.wheelsOnGrass = o.wheelsOnGrass
    this.trackIdx = o.trackIdx
    this.trackS = o.trackS
    this.lateral = o.lateral
    this.landImpact = o.landImpact
    this.hitImpact = o.hitImpact
    this.reversing = o.reversing
    this.offTrack = o.offTrack
    this.offTarget = o.offTarget
    this.brakeLamp = o.brakeLamp
    this.skidF = o.skidF
    this.skidR = o.skidR
    this.gear = o.gear
    this.stepHit = o.stepHit
    this.stepHitX = o.stepHitX
    this.stepHitZ = o.stepHitZ
    this.stepLand = o.stepLand
    this.wheelH.set(o.wheelH)
    this.wheelLoose.set(o.wheelLoose)
    this.wheelGrass.set(o.wheelGrass)
    this.wheelSand.set(o.wheelSand)
    this.dust.set(o.dust)
    this.wheelWet.set(o.wheelWet)
    this.spray.set(o.spray)
  }
}

/**
 * Push the car out of any obstacle it overlaps and bounce it off: the car is two circles on its
 * centreline, and each contact applies an impulse at the contact point (restitution plus friction), so
 * glancing and off-centre hits spin it. Arcade rigid body: unit mass, yaw inertia = radius of gyration².
 */
function collideObstacles(s: CarState, track: Track): void {
  const obstacles = obstaclesNear(track.obstacles, s.x, s.z)
  const ground = track.ground
  const movers = track.movers
  if (!obstacles.length && !movers.length && !ground) return
  const fx = Math.sin(s.heading)
  const fz = Math.cos(s.heading)
  for (let c = 0; c < 2; c++) {
    const off = c === 0 ? T.carCircleOffset : -T.carCircleOffset
    for (let i = 0; i < obstacles.length; i++) {
      // Not when airborne over it, nor when passing under it (a bridge).
      const o = obstacles[i]
      if (s.y <= o.top - 0.2 && s.y + CAR_HEIGHT > o.base) bounceOff(s, o, fx, fz, off)
    }
    for (let i = 0; i < movers.length; i++) {
      const o = movers[i]
      if (s.y <= o.top - 0.2 && s.y + CAR_HEIGHT > o.base) bounceOff(s, o, fx, fz, off)
    }
    // Rock sides of shaped ground: any cell standing higher than the car can climb.
    if (ground) {
      const n = ground.wallsNear(s.x + fx * off, s.z + fz * off, T.carRadius, s.y, ground.cellAt(s.x, s.z), walls)
      for (let i = 0; i < n; i++) bounceOff(s, walls[i], fx, fz, off)
    }
  }
}

/** Room a car needs to pass under something (m). */
const CAR_HEIGHT = 2.6

/** Rock walls by one of the car's circles (reused). */
const walls: Obstacle[] = []

/** One of the car's circles (`off` along its centreline) against one obstacle. */
function bounceOff(s: CarState, o: Obstacle, fx: number, fz: number, off: number): void {
  const k2 = T.carGyration * T.carGyration
  const ccx = s.x + fx * off
  const ccz = s.z + fz * off
  if (!circleVsObstacle(ccx, ccz, T.carRadius, o)) return
  const nx = contact.nx
  const nz = contact.nz
  s.x += nx * contact.depth
  s.z += nz * contact.depth
  // Lever arm from the car's centre to the contact point; spin about +y is -yawRate.
  const rx = contact.px - s.x
  const rz = contact.pz - s.z
  let wy = -s.yawRate
  const vcx = s.vx + wy * rz
  const vcz = s.vz - wy * rx
  const vn = vcx * nx + vcz * nz
  if (vn >= 0) return
  const rn = rz * nx - rx * nz
  const jn = (-(1 + T.hitRestitution) * vn) / (1 + (rn * rn) / k2)
  // Friction along the surface, capped by the normal impulse.
  let tx = vcx - vn * nx
  let tz = vcz - vn * nz
  const vt = Math.hypot(tx, tz)
  let jt = 0
  if (vt > 1e-6) {
    tx /= vt
    tz /= vt
    const rt = rz * tx - rx * tz
    jt = -Math.min(vt / (1 + (rt * rt) / k2), T.hitFriction * jn)
    s.vx += tx * jt
    s.vz += tz * jt
    wy += (rt * jt) / k2
  }
  s.vx += nx * jn
  s.vz += nz * jn
  wy += (rn * jn) / k2
  s.yawRate = -wy
  s.hitImpact = Math.max(s.hitImpact, -vn)
  noteHit(s, -vn, nx, nz)
  // Body knock: the hit's velocity change throws the body on its springs, like a sharp acceleration
  // (same signs as roll/pitch from acceleration), plus a jolt upward. It then settles on the springs.
  const dvx = nx * jn + tx * jt
  const dvz = nz * jn + tz * jt
  const dvF = dvx * fx + dvz * fz
  const dvL = dvx * -fz + dvz * fx
  const kickMax = T.knockMax
  s.pitchVel += clamp(-dvF * T.knockPitch, -kickMax, kickMax)
  s.rollVel += clamp(-dvL * T.knockRoll, -kickMax, kickMax)
  s.heaveVel += Math.min(Math.hypot(dvx, dvz) * T.knockHeave, kickMax)
  // A hard knock breaks a drift.
  if (-vn > 4) s.driftAmt *= 0.4
}

/**
 * Two cars touching: each car is two circles on its centreline (as against Scenery). Overlapping circles
 * are pushed apart and an equal-mass impulse (restitution, no friction) is applied at the contact, so a
 * shunt from behind pushes the car ahead on and an off-centre hit spins them. A `fixed` car (one that
 * has Crashed and stays where it stopped) doesn't move and takes the whole hit like Scenery. The closing
 * speed along the contact normal is the impact for both cars (hitImpact), so a hard enough hit Crashes both.
 */
export function collideCars(a: CarState, b: CarState, aFixed = false, bFixed = false): void {
  if (aFixed && bFixed) return
  if (Math.abs(a.y - b.y) > 1.5) return // one is in the air over the other
  const reach = 2 * (T.carCircleOffset + T.carRadius)
  if (Math.abs(a.x - b.x) > reach || Math.abs(a.z - b.z) > reach) return
  const k2 = T.carGyration * T.carGyration
  const ia = aFixed ? 0 : 1
  const ib = bFixed ? 0 : 1
  const R2 = 2 * T.carRadius
  for (let ca = 0; ca < 2; ca++) {
    for (let cb = 0; cb < 2; cb++) {
      const offA = ca === 0 ? T.carCircleOffset : -T.carCircleOffset
      const offB = cb === 0 ? T.carCircleOffset : -T.carCircleOffset
      const ax = a.x + Math.sin(a.heading) * offA
      const az = a.z + Math.cos(a.heading) * offA
      const bx = b.x + Math.sin(b.heading) * offB
      const bz = b.z + Math.cos(b.heading) * offB
      let dx = ax - bx
      let dz = az - bz
      const d2 = dx * dx + dz * dz
      if (d2 >= R2 * R2) continue
      const d = Math.sqrt(d2)
      if (d < 1e-6) {
        dx = 1
        dz = 0
      } else {
        dx /= d
        dz /= d
      }
      // Normal from b to a; push apart by inverse mass.
      const depth = R2 - d
      const share = depth / (ia + ib)
      a.x += dx * share * ia
      a.z += dz * share * ia
      b.x -= dx * share * ib
      b.z -= dz * share * ib
      // Contact point halfway between the circle centres.
      const px = (ax + bx) * 0.5
      const pz = (az + bz) * 0.5
      const rax = px - a.x
      const raz = pz - a.z
      const rbx = px - b.x
      const rbz = pz - b.z
      const wa = -a.yawRate
      const wb = -b.yawRate
      const vax = a.vx + wa * raz
      const vaz = a.vz - wa * rax
      const vbx = b.vx + wb * rbz
      const vbz = b.vz - wb * rbx
      const vn = (vax - vbx) * dx + (vaz - vbz) * dz
      if (vn >= 0) continue
      const rna = raz * dx - rax * dz
      const rnb = rbz * dx - rbx * dz
      const j = (-(1 + T.hitRestitution) * vn) / (ia + ib + (ia * rna * rna) / k2 + (ib * rnb * rnb) / k2)
      a.vx += dx * j * ia
      a.vz += dz * j * ia
      a.yawRate = -(wa + (rna * j * ia) / k2)
      b.vx -= dx * j * ib
      b.vz -= dz * j * ib
      b.yawRate = -(wb - (rnb * j * ib) / k2)
      a.hitImpact = Math.max(a.hitImpact, -vn)
      b.hitImpact = Math.max(b.hitImpact, -vn)
      noteHit(a, -vn, dx, dz)
      noteHit(b, -vn, -dx, -dz)
      if (-vn > 4) {
        a.driftAmt *= 0.4
        b.driftAmt *= 0.4
      }
    }
  }
}

/** Put the car at rest on the centreline at sample `idx`, facing along the track. */
export function placeCar(s: CarState, track: Track, idx: number): void {
  const i = clamp(Math.round(idx), 0, track.n - 1)
  s.x = track.px[i]
  s.z = track.pz[i]
  s.heading = track.headingAt(i)
  s.vx = s.vz = s.yawRate = 0
  s.y = s.groundY = track.pe[i]
  s.vy = 0
  s.grounded = true
  s.airTime = 0
  s.onIsland = true
  s.steerAngle = s.steerInput = s.pathRate = 0
  s.driftDir = s.driftAmt = s.driftRate = s.flickMem = 0
  s.roll = s.rollVel = s.pitch = s.pitchVel = s.heave = s.heaveVel = 0
  s.groundPitch = s.groundRoll = 0
  s.axF = s.ayF = 0
  s.speed = s.forwardSpeed = s.slipAngle = 0
  s.wheelsOnGrass = 0
  s.trackIdx = i
  s.trackS = track.ps[i]
  s.lateral = 0
  s.landImpact = 0
  s.hitImpact = 0
  s.reversing = false
  s.offTrack = false
  s.offTarget = 0
  s.brakeLamp = s.skidF = s.skidR = 0
  s.wheelH.fill(s.y)
  s.dust.fill(0)
}

// Per-step scratch (no allocation in the hot loop).
const centerQ = makeGroundSample()
const wheelQ = [makeGroundSample(), makeGroundSample(), makeGroundSample(), makeGroundSample()]
const wheelDrag = new Float64Array(4)

/**
 * Drift state machine. Returns true on the step a scandi flick fires.
 *  - Enter: handbrake + steer; a quick swing of the steering from one side to the other while the
 *    car is already yawing the first way (the scandi flick); or a natural slide on throttle.
 *  - Keep: throttle held with some steering into the corner. How much steering sets the line:
 *    a little = long sweeping drift, full lock = tight.
 *  - Leave: centre the steering (unwinds over ~1 s), lift off, or opposite lock (quickest).
 *  - Link: handbrake + steer the other way swaps a drift to the other side.
 */
function updateDrift(s: CarState, c: Controls, slideAngle: number, speed: number, dt: number): boolean {
  const raw = c.steer
  let flicked = false
  if (!s.grounded) {
    s.flickMem = moveTowards(s.flickMem, 0, (0.5 / T.flickWindow) * dt)
    return false
  }
  // Scandi flick: hard steer one way (the feint), then hard the other way within the window,
  // with the car already rotating the feint way.
  if (
    T.flick > 0 &&
    s.driftDir === 0 &&
    speed > T.flickMinSpeed &&
    Math.abs(raw) > 0.6 &&
    raw * s.flickMem < 0 &&
    Math.abs(s.flickMem) > 0.5 &&
    -Math.sign(raw) * s.yawRate > T.flickMinYaw
  ) {
    s.driftDir = Math.sign(raw)
    s.driftAmt = 0.55
    flicked = true
  }
  if (raw * s.flickMem >= 0 && Math.abs(raw) >= Math.abs(s.flickMem)) s.flickMem = raw
  else s.flickMem = moveTowards(s.flickMem, 0, (0.5 / T.flickWindow) * dt)

  if (speed > T.driftMinSpeed) {
    if (c.handbrake && Math.abs(raw) > 0.25) {
      const nd = Math.sign(raw)
      if (s.driftDir !== nd) {
        s.driftDir = nd
        s.driftAmt = Math.max(s.driftAmt, 0.35)
      }
    } else if (
      s.driftDir === 0 &&
      Math.abs(slideAngle) > T.driftEntryAngle &&
      c.throttle > 0.3 &&
      raw * slideAngle > 0 &&
      Math.abs(raw) > 0.5
    ) {
      s.driftDir = Math.sign(slideAngle)
      s.driftAmt = 0.3
    }
  }

  if (s.driftDir !== 0) {
    const u = raw * s.driftDir
    let rate: number
    if (speed < T.driftMinSpeed) rate = -3
    else if (c.handbrake) rate = T.driftEntryRate
    else if (u < -0.5) rate = -T.driftExitRate
    else if (c.throttle <= 0.3) rate = -T.driftLiftRate
    else if (u < T.driftKeepSteer && !flicked) rate = -T.driftCentreRate
    else rate = T.driftEntryRate
    s.driftAmt = clamp(s.driftAmt + rate * dt, 0, 1)
    if (s.driftAmt <= 0) {
      s.driftDir = 0
      s.flickMem = 0 // a drift ending is not a feint
    }
  }
  return flicked
}

/**
 * Handling model (arcade one-track model):
 *  - Steering sets the yaw rate the nose is asked to turn at (speed-sensitive turn radius).
 *    Front grip limits how much of that request the car can deliver and how quickly.
 *  - Rear grip limits how fast the velocity can follow the nose. When the nose turns faster
 *    than the rear can follow, the car slides. Handbrake cuts rear grip and adds rotation.
 *  - Drifting is a state (see updateDrift). While drifting, the nose is held at a slide angle,
 *    the engine drives along the direction of travel, and steering sets the line's curvature:
 *    a little steering into the corner = sweeping, full lock = tight. driftAssist blends this in.
 */
export function stepCar(s: CarState, c: Controls, track: Track, dt: number, mods: Readonly<DriveMods> = NEUTRAL_MODS): void {
  s.stepHit = 0
  s.stepLand = 0
  const a = T.cgToFront
  const b = T.cgToRear
  const L = a + b
  const halfTw = T.trackWidth * 0.5

  let fx = Math.sin(s.heading)
  let fz = Math.cos(s.heading)
  let rx = -fz
  let rz = fx

  // ── Ground under the car and each wheel ─────────────────
  track.query(s.x, s.z, s.trackIdx, centerQ)
  s.trackIdx = centerQ.idx
  s.trackS = centerQ.s
  s.lateral = centerQ.lateral
  s.onIsland = centerQ.onIsland
  const ground = track.ground
  s.belowRoad = 0
  let onShaped = false
  if (ground) {
    const road = centerQ.height
    onShaped = ground.under(s.x, s.z, s.y, centerQ)
    s.belowRoad = road - centerQ.height
  }
  const groundC = centerQ.onIsland ? centerQ.height : -Infinity

  // Surface grip multipliers averaged per axle.
  let surfF = 0
  let surfR = 0
  let speedFactor = 0
  let grass = 0
  /** How much of the rear axle is on sand, 0..1 (sand slides are more forgiving). */
  let rearSand = 0
  for (let w = 0; w < 4; w++) {
    const lon = w < 2 ? a : -b
    const lat = w & 1 ? halfTw : -halfTw
    const q = wheelQ[w]
    track.query(s.x + fx * lon + rx * lat, s.z + fz * lon + rz * lat, s.trackIdx, q)
    if (ground) {
      ground.under(s.x + fx * lon + rx * lat, s.z + fz * lon + rz * lat, s.y, q)
      // A wheel over an edge hangs a little; one against a rock side doesn't ride up it.
      if (centerQ.onIsland) q.height = clamp(q.height, groundC - 1, groundC + 0.6)
    }
    s.wheelH[w] = q.onIsland ? q.height : (centerQ.onIsland ? centerQ.height : s.y) - 1
    let grip = q.wTarmac * T.tarmacGrip + q.wDirt * T.dirtGrip + q.wSand * T.sandGrip + q.wGrass * T.grassGrip
    if (!q.onIsland) grip *= 0.2
    // A wet Road: puddles (whole Voronoi cells, drawn by the road shader) cost puddleGrip more.
    let wet = 0
    if (track.wet > 0 && q.roadness > 0.5) {
      wet = track.wet
      if (inPuddle(s.x + fx * lon + rx * lat, s.z + fz * lon + rz * lat)) {
        grip *= 1 - T.puddleGrip * track.wet
        wet *= 2
      }
    }
    s.wheelWet[w] = wet
    wheelDrag[w] = q.wTarmac * T.tarmacDrag + q.wDirt * T.dirtDrag + q.wSand * T.sandDrag + q.wGrass * T.grassDrag
    speedFactor += 0.25 * (q.wTarmac * T.tarmacSpeed + q.wDirt * T.dirtSpeed + q.wSand * T.sandSpeed + q.wGrass * T.grassSpeed)
    if (w >= 2) rearSand += 0.5 * q.wSand
    if (q.wGrass > 0.5) grass++
    const loose = q.onIsland ? 1 - q.wTarmac : 0
    s.wheelLoose[w] = loose
    const looseSum = q.wGrass + q.wDirt + q.wSand
    s.wheelGrass[w] = loose > 0.01 && looseSum > 0 ? q.wGrass / looseSum : 0
    s.wheelSand[w] = loose > 0.01 && looseSum > 0 ? q.wSand / looseSum : 0
    if (w < 2) surfF += grip * 0.5
    else surfR += grip * 0.5
  }
  s.wheelsOnGrass = grass
  // Weather (rain, snow) scales every tyre force: lateral grip and the slide limits here, and below the
  // ones that are capped on a dry road (steering bite, braking, traction), so it's felt below the limit too.
  const wg = track.weatherGrip * mods.grip
  const dryF = surfF
  const dryR = surfR
  surfF *= wg
  surfR *= wg
  // Leaving the track costs half your speed. Once the car is more than offroadMargin (one car width) beyond
  // the road edge, it's braked to offroadSpeed of what it was doing; after that it can go no faster than
  // offroadSpeed of top speed until it's back within the margin.
  const offCap = T.topSpeed * T.offroadSpeed
  if (centerQ.offDist > T.offroadMargin) {
    if (!s.offTrack) {
      s.offTrack = true
      s.offTarget = Math.min(offCap, Math.hypot(s.vx, s.vz) * T.offroadSpeed)
    }
  } else if (centerQ.offDist < T.offroadMargin - 0.5) s.offTrack = false

  // ── Vertical: follow the ground, or fly ─────────────────
  const vyBefore = s.vy
  const wasGrounded = s.grounded
  let groundVy = groundC > -Infinity && s.groundY > -Infinity ? (groundC - s.groundY) / dt : 0
  // Over the edge of a step the ground is somewhere else, not moving.
  // Nor is a rise on shaped ground, or one steeper than any Road ramp: rock never throws a car up.
  if (ground && (Math.abs(groundC - s.groundY) > 0.5 || groundVy > (onShaped ? 0 : 0.3) * Math.hypot(s.vx, s.vz))) groundVy = 0
  s.groundY = groundC
  s.vy -= T.gravity * dt
  s.y += s.vy * dt
  if (groundC > -Infinity && s.y <= groundC + (wasGrounded ? 0.02 : 0) && s.y > groundC - 1.0) {
    const impact = groundVy - vyBefore
    if (impact > 0.05) {
      s.heaveVel -= impact * T.landingSquash
      if (!wasGrounded && s.airTime > 0.08) {
        s.landImpact = Math.max(s.landImpact, impact)
        s.stepLand = Math.max(s.stepLand, impact)
      }
    }
    s.y = groundC
    s.vy = groundVy
    s.grounded = true
    s.airTime = 0
  } else {
    s.grounded = false
    s.airTime += dt
  }

  // ── Steering input (rate limited so keys and touch feel the same) ──
  {
    const target = mods.pull === 0 ? c.steer : clamp(c.steer + mods.pull, -1, 1)
    const returning = Math.abs(target) < Math.abs(s.steerInput) || target * s.steerInput < 0
    s.steerInput = moveTowards(s.steerInput, target, (returning ? T.steerReturnRate : T.steerRate) * mods.steerRate * dt)
  }

  let vF = s.vx * fx + s.vz * fz
  let vL = s.vx * rx + s.vz * rz
  const absVF = Math.abs(vF)
  const speed0 = Math.hypot(s.vx, s.vz)
  // Slide angle: positive = nose is right of the direction of travel (a right-hand drift).
  const slideAngle = speed0 > 1 ? -Math.atan2(vL, Math.max(absVF, 1)) : 0
  const dirSign = vF >= 0 ? 1 : -1
  // 0 while gripping, 1 when properly sideways. Kept well above normal cornering slip so turn-in never snaps.
  const slide = smoothstep(T.slipPeak, T.slipPeak * 2.5, Math.abs(slideAngle)) * smoothstep(3, 8, speed0)
  const vx0 = s.vx
  const vz0 = s.vz

  // ── Drift state: entered by handbrake, a scandi flick, or a natural slide; kept alive by throttle ──
  const flicked = updateDrift(s, c, slideAngle, speed0, dt)
  const d = s.driftDir
  const k = s.grounded ? clamp(s.driftAmt * T.driftAssist, 0, 1) : 0
  // Steering relative to the drift: +1 = into the corner, -1 = away from it.
  const u = d !== 0 ? clamp(s.steerInput * d, -1, 1) : 0

  if (s.grounded) {
    // ── Longitudinal ──────────────────────────────────────
    let accF = 0
    let accEngine = 0
    s.gear = mods.stuckGear > 0 ? mods.stuckGear : gearFor(speed0)
    if (c.throttle > 0) {
      const vmax = (s.offTrack ? Math.min(T.topSpeed * speedFactor, offCap) : T.topSpeed * speedFactor) * mods.topSpeed
      let drive: number
      if (mods.stuckGear > 0) {
        // Stuck in one gear: a low gear runs out of revs early (low top speed); a high gear pulls weakly
        // from low speed (poor acceleration).
        const vg = GEAR_TOPS[mods.stuckGear - 1] * vmax
        const kg = vF > 0 ? speed0 / vg : 0
        const lowPull = mods.stuckGear <= 2 ? 1 : clamp(0.25 + speed0 / (0.55 * vg), 0.25, 1)
        drive = Math.max(0, 1 - kg * kg) * lowPull
      } else {
        const kv = vF > 0 ? speed0 / vmax : 0
        drive = Math.max(0, 1 - kv * kv)
      }
      accEngine = (c.throttle * T.engineForce * drive * wg * mods.power) / T.mass
      accF += accEngine
    }
    // Off-throttle: smooth engine braking that fades to nothing at standstill.
    // Brake held at (near) standstill, or already rolling backwards: reverse gear.
    s.reversing = c.brake > 0 && c.throttle < 0.05 && vF < T.reverseEngage
    if (s.reversing) {
      const back = Math.max(0, -vF) / T.reverseSpeed
      accF -= (c.brake * T.reverseForce * Math.max(0, 1 - back * back)) / T.mass
    } else {
      if (c.throttle < 0.05) accF -= dirSign * Math.min(T.autoBrake, absVF * 1.5)
      // Footbrake: strong, scaled by surface grip (less bite on dirt, sand and Off-road), eases off at a stop.
      if (c.brake > 0) {
        const bite = (0.35 + 0.65 * Math.min(1, (dryF + dryR) * 0.5)) * wg
        accF -= dirSign * Math.min(c.brake * T.brakeDecel * bite, absVF * 6)
      }
    }
    if (c.handbrake) accF -= dirSign * Math.min(T.handbrakeBrake, absVF * 2)
    if (s.offTrack) {
      if (absVF > s.offTarget + 0.2) {
        // No drive while being slowed: the throttle can't hold the car above the target.
        accF -= accEngine
        accEngine = 0
        accF -= dirSign * Math.min(T.offroadBrake, (absVF - s.offTarget) * 20)
      }
      // Once down to it, the limit relaxes to the off-road top speed.
      else s.offTarget = offCap
    }
    let dragSum = 0
    let tug = 0
    for (let w = 0; w < 4; w++) {
      dragSum += wheelDrag[w] * 0.25
      // Wheels on draggy surfaces on one side tug the nose that way.
      tug += (w & 1 ? 1 : -1) * wheelDrag[w]
    }
    accF -= dragSum * vF
    const slope = ((s.wheelH[0] + s.wheelH[1] - s.wheelH[2] - s.wheelH[3]) * 0.5) / L
    accF -= G * clamp(slope, -0.6, 0.6)

    // ── Grip model: rear grip pulls the velocity in line with the nose ──
    let latGrip = T.gripRear * surfR * G
    if (c.handbrake) latGrip *= T.handbrakeGrip
    // Once sliding, grip drops (slides keep sliding); throttle eats more of it.
    latGrip *= 1 - (1 - T.slideGrip) * slide
    latGrip *= 1 - T.throttleRearSlip * c.throttle * slide
    const accL = clamp(-vL * T.latStiffness, -latGrip, latGrip)
    const g = 1 - k
    // Front tyres bite too: a little in normal cornering (fading out in a drift), more under handbrake,
    // where they are what drags the car round while the rear is loose. Never more than closes the slip.
    const frontLat = (c.handbrake ? T.handbrakeFrontGrip : T.frontLatGrip * g) * surfF * G
    const latNeed = -vL * T.latStiffness - accL * g
    const accLF = clamp(latNeed, -frontLat, frontLat)
    s.vx += ((fx * accF + rx * accL) * g + rx * accLF) * dt
    s.vz += ((fz * accF + rz * accL) * g + rz * accLF) * dt

    // ── Drift model: the engine drives along the direction of travel and steering sets the line ──
    if (k > 0 && speed0 > 1) {
      const ux = s.vx / speed0
      const uz = s.vz / speed0
      // Four-wheel drive: the front wheels pull along the nose, so throttle drags the car round the
      // corner and out of the slide (a four-wheel drift) instead of only pushing it along the slide.
      const pull = accEngine * T.awdPull
      const accV = accF - pull - T.driftScrub * (1 + T.sandRecover * rearSand) * Math.abs(Math.sin(slideAngle))
      s.vx += (ux * accV + fx * pull) * k * dt
      s.vz += (uz * accV + fz * pull) * k * dt
      let tr = T.driftTurn * clamp(u, 0, 1)
      if (c.handbrake) tr += T.driftHandbrakeTurn
      tr *= 1 - T.driftThrottleWiden * c.throttle
      tr *= 0.6 + 0.4 * Math.min(1, surfR)
      tr = Math.min(tr, (T.driftMaxG * G) / speed0)
      s.driftRate += (tr * d - s.driftRate) * (1 - Math.exp(-T.driftLineResponse * dt))
      const turn = s.driftRate * k * dt // + = rotate velocity right (decreasing atan2(x, z))
      const cs = Math.cos(turn)
      const sn = Math.sin(turn)
      const nvx = s.vx * cs - s.vz * sn
      const nvz = s.vx * sn + s.vz * cs
      s.vx = nvx
      s.vz = nvz
    }

    // How fast the direction of travel is turning (right-positive).
    const sp2 = s.vx * s.vx + s.vz * s.vz
    s.pathRate = sp2 > 1 ? (vx0 * s.vz - vz0 * s.vx) / (sp2 * dt) : 0
    if (k === 0) s.driftRate = s.pathRate

    // ── Yaw ───────────────────────────────────────────────
    const frontAuth = clamp(T.gripFront * dryF, 0.15, 1) * wg
    const sr = Math.min(1, absVF / T.steerSpeedRef)
    const R = T.turnRadiusLow + (T.turnRadiusHigh - T.turnRadiusLow) * sr * sr
    let yawGrip = ((s.steerInput * absVF) / R) * frontAuth * dirSign
    // Don't ask the nose to turn tighter than the rear can follow on grippy surfaces (that slides and
    // runs wide = understeer). Loose surfaces get more headroom so they still step out into drifts.
    if (absVF > 1) {
      const looseShare = 1 - (1 - T.sandRotate) * rearSand
      const margin = T.gripRotateCap + T.looseRotate * looseShare * Math.max(0, 1 - surfR)
      const cap = (margin * (T.gripRear * surfR + T.frontLatGrip * surfF) * G) / absVF
      yawGrip = clamp(yawGrip, -cap, cap)
    }
    // Weight on the nose (lift-off or braking) helps the car rotate into a corner.
    yawGrip *= 1 + T.liftTurnIn * Math.max(c.brake, 0.5 * (1 - c.throttle))
    if (c.handbrake) yawGrip *= T.handbrakeYaw
    // Outside a drift, a slide straightens itself: the nose eases back toward the direction of travel.
    // Strong off-throttle; weaker on throttle so a loose car can still slide into a drift.
    if (!c.handbrake) {
      // Sand is forgiving: slides straighten sooner.
      const sandEase = 1 + T.sandRecover * rearSand
      const recover = Math.min(1, slide * (1 - T.slideRecoverThrottle * c.throttle) * sandEase)
      yawGrip += (s.pathRate - slideAngle * T.slideRecover * sandEase - yawGrip) * recover
    }
    // In a drift the nose is held at a slide angle: bigger with more steering into the corner, and with throttle.
    const want = d * Math.max(0.05, T.driftAngle + T.driftAngleSteer * u + T.driftAngleThrottle * c.throttle)
    const yawDrift = s.pathRate + (want - slideAngle) * T.driftHold
    let yawTarget = yawGrip + (yawDrift - yawGrip) * k
    if (Math.abs(slideAngle) > T.maxSlip) {
      yawTarget = s.pathRate - Math.sign(slideAngle) * (Math.abs(slideAngle) - T.maxSlip) * 8
    }
    s.yawRate += (yawTarget - s.yawRate) * (1 - Math.exp(-T.yawResponse * Math.max(frontAuth, k) * dt))
    if (flicked) s.yawRate += d * T.flick
    s.yawRate += tug * T.grassTug * vF * dt
  } else {
    s.pathRate = 0
    s.yawRate += s.steerInput * T.airSteer * dt
    s.yawRate /= 1 + 0.5 * dt
  }

  // Air drag.
  {
    const sp = Math.hypot(s.vx, s.vz)
    const k = Math.min(1, ((T.airDrag * sp) / T.mass) * dt)
    s.vx -= s.vx * k
    s.vz -= s.vz * k
  }

  // Body-frame acceleration this step (drives the visual roll and pitch).
  const ax = ((s.vx - vx0) * fx + (s.vz - vz0) * fz) / dt
  const ay = ((s.vx - vx0) * rx + (s.vz - vz0) * rz) / dt

  // ── Integrate ──────────────────────────────────────────
  s.heading = wrapAngle(s.heading - s.yawRate * dt)
  s.x += s.vx * dt
  s.z += s.vz * dt
  if (track.obstacles.length || track.movers.length || track.ground) collideObstacles(s, track)

  fx = Math.sin(s.heading)
  fz = Math.cos(s.heading)
  rx = -fz
  rz = fx
  vF = s.vx * fx + s.vz * fz
  vL = s.vx * rx + s.vz * rz
  const speed = Math.hypot(s.vx, s.vz)
  const beta = speed > 1 ? Math.atan2(vL, Math.max(Math.abs(vF), 1)) : 0
  s.speed = speed
  s.forwardSpeed = vF
  s.slipAngle = beta

  // Visual front wheel angle: steering, swinging toward the direction of travel (counter-steer) in a slide.
  {
    const maxVis = T.steerVisual * (1 - 0.6 * Math.min(1, absVF / T.steerSpeedRef))
    const steerVis = s.steerInput * maxVis
    s.steerAngle = steerVis + (clamp(beta, -0.6, 0.6) - steerVis) * Math.max(slide, k) * T.counterSteerVisual
  }

  // ── Lamps and tyre marks (visual) ─────────────────────
  // Brake lamps: footbrake (not while reversing) or handbrake.
  s.brakeLamp = s.reversing ? 0 : Math.max(c.brake, c.handbrake ? 1 : 0)
  if (s.grounded) {
    const side = smoothstep(0.1, 0.35, Math.abs(beta)) * smoothstep(4, 10, speed)
    const lock = c.brake > 0 && !s.reversing ? c.brake * smoothstep(12, 28, speed) * 0.6 : 0
    // Four-wheel drive: a full-throttle launch spins all four tyres briefly.
    const launch = c.throttle > 0.9 && vF >= 0 && vF < 12 ? (1 - vF / 12) * 0.7 : 0
    const hand = c.handbrake ? smoothstep(2, 8, speed) : 0
    s.skidF = Math.max(side * 0.8, lock, launch)
    s.skidR = Math.max(side, lock, launch, hand)
    // Dust from the driven tyres on loose ground: some just from rolling at speed, more under power
    // (wheelspin) and when the tyres slide.
    const drive = c.throttle > 0 ? c.throttle : s.reversing ? c.brake : 0
    const roll = smoothstep(2, 25, speed)
    for (let w = 0; w < 4; w++) {
      const front = w < 2
      if (front && T.driveFront <= 0) {
        s.dust[w] = 0
        continue
      }
      const kick = Math.max(roll * 0.35, drive * (0.4 + 0.6 * roll), front ? s.skidF : s.skidR)
      // A wet Road doesn't raise dust.
      s.dust[w] = Math.min(1, s.wheelLoose[w] * kick) * (1 - 0.85 * Math.min(1, s.wheelWet[w]))
    }
    // Spray off every tyre on a wet Road, growing with speed, much more through a puddle.
    const sprayRoll = smoothstep(3, 30, speed)
    for (let w = 0; w < 4; w++) {
      const slide = w < 2 ? s.skidF : s.skidR
      s.spray[w] = Math.min(1, s.wheelWet[w] * 0.5 * Math.max(sprayRoll, slide * 0.8) * (w < 2 ? 0.7 : 1))
    }
  } else {
    s.skidF = s.skidR = 0
    s.dust.fill(0)
    s.spray.fill(0)
  }

  // ── Wheels spin ────────────────────────────────────────
  const spin = (vF / T.wheelRadius) * dt
  s.spinFront = (s.spinFront + spin) % (Math.PI * 2)
  if (!(c.handbrake && s.grounded)) s.spinRear = (s.spinRear + spin) % (Math.PI * 2)

  // ── Visual suspension springs ──────────────────────────
  const fa = Math.min(1, 10 * dt)
  s.axF += (ax - s.axF) * fa
  s.ayF += (ay - s.ayF) * fa
  const slipRoll = s.grounded ? clamp(beta, -0.8, 0.8) * T.rollPerSlip * Math.max(slide, k) : 0
  const rollTarget = clamp((-s.ayF / G) * T.rollPerG + slipRoll, -T.maxRoll, T.maxRoll)
  s.rollVel += (T.rollStiffness * (rollTarget - s.roll) - T.rollDamping * s.rollVel) * dt
  s.roll += s.rollVel * dt
  const pitchTarget = clamp((-s.axF / G) * T.pitchPerG, -T.maxPitch, T.maxPitch)
  s.pitchVel += (T.pitchStiffness * (pitchTarget - s.pitch) - T.pitchDamping * s.pitchVel) * dt
  s.pitch += s.pitchVel * dt
  s.heaveVel += (-T.heaveStiffness * s.heave - T.heaveDamping * s.heaveVel) * dt
  s.heave += s.heaveVel * dt
  if (s.heave < -T.suspTravel) {
    s.heave = -T.suspTravel
    if (s.heaveVel < 0) s.heaveVel = 0
  } else if (s.heave > T.suspTravel) {
    s.heave = T.suspTravel
    if (s.heaveVel > 0) s.heaveVel = 0
  }

  // Chassis follows the ground plane under the wheels; in the air it eases toward the trajectory.
  if (s.grounded) {
    const h = s.wheelH
    const gp = Math.atan2((h[2] + h[3] - h[0] - h[1]) * 0.5, L)
    const gr = Math.atan2((h[0] + h[2] - h[1] - h[3]) * 0.5, T.trackWidth)
    const k = Math.min(1, 25 * dt)
    s.groundPitch += (gp - s.groundPitch) * k
    s.groundRoll += (gr - s.groundRoll) * k
  } else {
    const k = Math.min(1, 3 * dt)
    const gp = -Math.atan2(s.vy, Math.max(speed, 1)) * 0.5
    s.groundPitch += (gp - s.groundPitch) * k
    s.groundRoll += (0 - s.groundRoll) * k
  }
}
