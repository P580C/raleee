/**
 * Damage and Failures (Championship only): what impacts do to a car, and what can go wrong with it.
 *
 *  - Damage, per zone 0..1, from impacts (Scenery or another car) scaled by the closing speed above a
 *    small no-damage threshold, and from hard landings. A hit from ahead damages the Front, from the side
 *    (or a hard landing) the Suspension; every hit also adds to the Body.
 *  - Front damage costs power and top speed; Suspension damage costs grip and adds a steady pull to the
 *    side it was first hit on; Body damage is looks only.
 *  - Failures: chance faults during a run, more likely with Damage. A puncture (slower, less grip, pulls),
 *    overheating (power falls away), a stuck gear, suspension failure (less grip, slow steering) and light
 *    failure (one headlight dead, the other flickering). None ends a run; each happens at most once per
 *    run; they clear when the Round ends.
 *
 * Pure: the car simulation reads the resulting DriveMods; the game reads the rest for visuals.
 */
import { tuning as T } from '../tuning'
import { clamp } from './math'
import { gearFor, NEUTRAL_MODS, type CarState, type DriveMods } from './vehicle'

export type DamageZone = 'front' | 'susp' | 'body'
export const DAMAGE_ZONES: readonly DamageZone[] = ['front', 'susp', 'body']

/** A car's Damage, as carried between Rounds. */
export interface Damage {
  front: number
  susp: number
  body: number
  /** Side the Suspension pulls to: +1 right, -1 left, 0 not yet. */
  side: number
}

export function noDamage(): Damage {
  return { front: 0, susp: 0, body: 0, side: 0 }
}

export type FailureKind = 'puncture' | 'overheating' | 'stuckGear' | 'suspension' | 'lights'
export const FAILURES: readonly FailureKind[] = ['puncture', 'overheating', 'stuckGear', 'suspension', 'lights']

/** A car's Damage and Failures during one Round. */
export class CarCondition {
  readonly damage: Damage
  /** Failures suffered this run, in order. */
  readonly failures: FailureKind[] = []
  /** Corner with the puncture (0 FL, 1 FR, 2 RL, 3 RR), or -1. */
  punctureCorner = -1
  /** Seconds since overheating started (-1 = not overheating). */
  overheatT = -1
  /** Gear the box stuck in (0 = none). */
  stuckGear = 0
  readonly mods: DriveMods = { ...NEUTRAL_MODS }

  constructor(
    carried: Damage = noDamage(),
    private readonly rand: () => number = Math.random,
  ) {
    this.damage = { ...carried }
    this.refresh()
  }

  has(kind: FailureKind): boolean {
    return this.failures.includes(kind)
  }

  /**
   * After each sim step: turn this step's impact and landing into Damage, roll for Failures, and update
   * the driving modifiers. Returns a Failure that started this step, if any.
   */
  afterStep(s: CarState, dt: number): FailureKind | null {
    let hitDamage = 0
    if (s.stepHit > T.damageMinImpact) hitDamage = this.hit(s, s.stepHit, s.stepHitX, s.stepHitZ)
    if (s.stepLand > T.landDamageMin) this.add('susp', (s.stepLand - T.landDamageMin) / T.landDamageFull, 0)
    let started: FailureKind | null = null
    // A hard hit can puncture a tyre there and then.
    if (hitDamage > 0 && !this.has('puncture') && this.rand() < hitDamage * T.punctureHitChance) started = this.fail('puncture', s)
    if (!started) {
      const d = this.damage
      const any = (d.front + d.susp + d.body) / 3
      for (const kind of FAILURES) {
        if (this.has(kind)) continue
        const extra = kind === 'overheating' ? d.front : kind === 'suspension' ? d.susp : kind === 'stuckGear' ? d.front * 0.4 : kind === 'lights' ? d.body * 0.3 : any * 0.3
        if (this.rand() < (T.failureBase + T.failurePerDamage * extra) * dt) {
          started = this.fail(kind, s)
          break
        }
      }
    }
    if (this.overheatT >= 0) this.overheatT += dt
    this.refresh()
    return started
  }

  /** Make a Failure happen now (each kind at most once per run). */
  fail(kind: FailureKind, s: CarState): FailureKind | null {
    if (this.has(kind)) return null
    this.failures.push(kind)
    if (kind === 'puncture') this.punctureCorner = Math.floor(this.rand() * 4) % 4
    else if (kind === 'overheating') this.overheatT = 0
    else if (kind === 'stuckGear') this.stuckGear = gearFor(s.speed)
    this.refresh()
    return kind
  }

  /** Damage from one impact pushing the car along (nx, nz). Returns the zone Damage done. */
  private hit(s: CarState, impact: number, nx: number, nz: number): number {
    const amount = (impact - T.damageMinImpact) / T.damageFullImpact
    // The hit came from -n; in the car's frame (forward f, right r).
    const fx = Math.sin(s.heading)
    const fz = Math.cos(s.heading)
    const fromAhead = -(nx * fx + nz * fz)
    const fromRight = -(nx * -fz + nz * fx)
    const zone: DamageZone = fromAhead > 0.6 ? 'front' : 'susp'
    this.add(zone, amount, fromRight > 0 ? 1 : -1)
    this.add('body', amount * T.damageBodyShare, 0)
    return amount
  }

  private add(zone: DamageZone, amount: number, side: number): void {
    const d = this.damage
    d[zone] = clamp(d[zone] + amount, 0, 1)
    if (zone === 'susp' && d.side === 0) d.side = side !== 0 ? side : this.rand() < 0.5 ? -1 : 1
  }

  /** Recompute the driving modifiers from Damage and Failures. */
  private refresh(): void {
    const d = this.damage
    const m = this.mods
    let power = 1 - T.frontDamagePower * d.front
    let top = 1 - T.frontDamagePower * d.front
    let grip = 1 - T.suspDamageGrip * d.susp
    let pull = T.suspDamagePull * d.susp * d.side
    let steer = 1
    if (this.overheatT >= 0) power *= 1 - (1 - T.overheatPower) * Math.min(1, this.overheatT / T.overheatRamp)
    if (this.punctureCorner >= 0) {
      top *= T.punctureSpeed
      grip *= T.punctureGrip
      pull += (this.punctureCorner & 1 ? 1 : -1) * T.puncturePull
    }
    if (this.has('suspension')) {
      grip *= T.suspFailGrip
      steer *= T.suspFailSteer
    }
    m.power = power
    m.topSpeed = top
    m.grip = grip
    m.pull = pull
    m.steerRate = steer
    m.stuckGear = this.stuckGear
  }
}
