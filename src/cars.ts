/**
 * The cars the player can pick. Each has its own body, wheels and a few handling numbers laid over the
 * shared tuning (tuning.ts stays the base, so the ?debug sliders still work on whichever car is driving).
 */
import type { Group } from 'three'
import type { EngineId } from './audio/firingOrder/engines'
import { buildHatchShell, HATCH_ARCH_RISE, HATCH_COLORS, HATCH_WHEEL } from './render/carHatch'
import { buildCamperShell, CAMPER_ARCH_RISE, CAMPER_COLORS, CAMPER_WHEEL } from './render/carCamper'
import { buildMidshipShell, MIDSHIP_ARCH_RISE, MIDSHIP_COLORS, MIDSHIP_WHEEL } from './render/carMidship'
import { buildMiniShell, MINI_ARCH_RISE, MINI_COLORS, MINI_WHEEL } from './render/carMini'
import { ARCH_RISE, buildCarShell, CAR_COLORS, RALLY_WHEEL, type WheelStyle } from './render/carModel'
import { tuning, type Tuning } from './tuning'

export interface CarDef {
  id: string
  name: string
  /** One line for the menu card. */
  blurb: string
  /** Menu card swatch: body, roof / band, trim. */
  swatch: [string, string, string]
  /** Engine sound, simulated (audio/firingOrder/engines.ts). */
  engineSim: EngineId
  /** The simple engine sound that stands in where the simulation can't run (audio/sound.ts ENGINES;
   *  default the revvy rally four). */
  engine?: 'rally' | 'v6' | 'midship' | 'aircooled'
  /** Simple engine only: a putting tick-over at idle that stops as soon as you accelerate. */
  idleTick?: boolean
  /** The Class it races in (Championships are for one Class each). */
  carClass: string
  /** Price in the shop. */
  price: number
  /** 1..5 bars on the menu card. */
  stats: { power: number; grip: number; drift: number }
  buildShell: (wheelZF: number, wheelZR: number, wheelR: number) => Group
  wheel: WheelStyle
  /** Arch top above the tyre at rest (1x model scale): caps how far a wheel may rise into the body. */
  archRise: number
  /** Lamp centres on the shell (1x model scale, +x = car's left, +z = forward) for glows and beams.
   *  Head lamps: [x, y, z, size]; tail lamps: [x, y, z]. */
  lamps: { head: [number, number, number, number][]; tail: [number, number, number][] }
  /** Handling overrides on top of tuning.ts. Wheel positions (cgToFront, cgToRear, trackWidth, wheelRadius)
   *  and the collision circles may be overridden too, for a car with its own proportions. */
  tuning: Partial<Tuning>
}

export const CARS: CarDef[] = [
  {
    id: 'coupe',
    name: 'OWDI 44',
    blurb: '4WD rally weapon. Big grip, throttle pulls it round.',
    carClass: 'Group B',
    price: 30000,
    engineSim: 'rallyFive',
    idleTick: true,
    swatch: [CAR_COLORS.body, CAR_COLORS.yellow, CAR_COLORS.red],
    stats: { power: 5, grip: 5, drift: 3 },
    buildShell: buildCarShell,
    wheel: RALLY_WHEEL,
    archRise: ARCH_RISE,
    // Square headlamps plus the four spot lamps on the bumper.
    lamps: {
      head: [[0.48, 0.56, 2.0, 1], [-0.48, 0.56, 2.0, 1], [0.18, 0.34, 2.06, 0.6], [-0.18, 0.34, 2.06, 0.6], [0.4, 0.34, 2.06, 0.6], [-0.4, 0.34, 2.06, 0.6]],
      tail: [[0.515, 0.68, -2.0], [-0.515, 0.68, -2.0]],
    },
    tuning: {},
  },
  {
    id: 'hatch',
    name: 'BW Holf',
    blurb: 'The original. Rear-drive, light and tail-happy.',
    carClass: 'Clubman',
    price: 0,
    engineSim: 'flatFour',
    engine: 'aircooled',
    idleTick: true,
    swatch: [HATCH_COLORS.body, HATCH_COLORS.cream, HATCH_COLORS.black],
    stats: { power: 3, grip: 3, drift: 5 },
    buildShell: buildHatchShell,
    wheel: HATCH_WHEEL,
    archRise: HATCH_ARCH_RISE,
    // Twin round headlamps each side.
    lamps: {
      head: [[0.4, 0.55, 1.98, 0.8], [-0.4, 0.55, 1.98, 0.8], [0.6, 0.55, 1.98, 0.8], [-0.6, 0.55, 1.98, 0.8]],
      tail: [[0.52, 0.62, -1.77], [-0.52, 0.62, -1.77]],
    },
    // Two-wheel drive: no 4WD pull, less power, and a rear that lets go sooner.
    tuning: { awdPull: 0, driveFront: 0, engineForce: 17000, topSpeed: 52, gripFront: 1.7, gripRear: 1.85, slideGrip: 0.8, frontLatGrip: 0, handbrakeFrontGrip: 0 },
  },
  {
    id: 'midship',
    name: 'Fjord 200RS',
    blurb: 'Mid-engined 4WD. Turns in sharp, rotates on a lift.',
    carClass: 'Group B',
    price: 42000,
    engineSim: 'groupBFour',
    engine: 'midship',
    idleTick: true,
    swatch: [MIDSHIP_COLORS.body, MIDSHIP_COLORS.blue, MIDSHIP_COLORS.black],
    stats: { power: 5, grip: 4, drift: 4 },
    buildShell: buildMidshipShell,
    wheel: MIDSHIP_WHEEL,
    archRise: MIDSHIP_ARCH_RISE,
    lamps: {
      head: [[0.5, 0.48, 1.98, 1], [-0.5, 0.48, 1.98, 1], [0.24, 0.36, 2.04, 0.6], [-0.24, 0.36, 2.04, 0.6]],
      tail: [[0.47, 0.62, -1.98], [-0.47, 0.62, -1.98]],
    },
    // A touch more power, a livelier rear and a quicker nose than the coupe; a little less 4WD pull; 15% more
    // front grip than the base (gripFront 1.8, frontLatGrip 0.25).
    tuning: { engineForce: 27000, topSpeed: 61, gripFront: 2.07, frontLatGrip: 0.29, gripRear: 2.15, awdPull: 0.32, yawResponse: 16, liftTurnIn: 0.45, carGyration: 2.0 },
  },
  {
    id: 'mini',
    name: 'Mini Super',
    blurb: 'Tiny 60s front-driver. Darts into corners, tucks in on a lift.',
    carClass: 'Clubman',
    price: 9000,
    engineSim: 'hotHatch',
    swatch: [MINI_COLORS.body, MINI_COLORS.white, MINI_COLORS.black],
    stats: { power: 2, grip: 4, drift: 4 },
    buildShell: buildMiniShell,
    wheel: MINI_WHEEL,
    archRise: MINI_ARCH_RISE,
    lamps: {
      head: [[0.48, 0.58, 1.52, 0.9], [-0.48, 0.58, 1.52, 0.9], [0.2, 0.36, 1.62, 0.6], [-0.2, 0.36, 1.62, 0.6]],
      tail: [[0.58, 0.6, -1.52], [-0.58, 0.6, -1.52]],
    },
    // Short and narrow (its own wheel positions and collision circles). Front-drive: the pull is the front
    // wheels dragging the nose round; it rotates readily on a lift and rolls a bit more.
    tuning: {
      cgToFront: 2.0, cgToRear: 2.05, trackWidth: 2.7, wheelRadius: 0.56, carRadius: 1.55, carCircleOffset: 1.45, carGyration: 1.8,
      engineForce: 18500, topSpeed: 50, awdPull: 0.25, gripFront: 2.0, gripRear: 1.9, slideGrip: 0.82, yawResponse: 17,
      liftTurnIn: 0.5, frontLatGrip: 0.3, rollPerG: 0.055,
    },
  },
  {
    id: 'camper',
    name: 'Camper Van',
    blurb: 'Slow, comfy and in no hurry at all. Surf\'s up.',
    carClass: 'Camper',
    price: 2500,
    engineSim: 'tdi',
    swatch: [CAMPER_COLORS.body, CAMPER_COLORS.cream, CAMPER_COLORS.board],
    engine: 'v6',
    stats: { power: 1, grip: 2, drift: 2 },
    buildShell: buildCamperShell,
    wheel: CAMPER_WHEEL,
    archRise: CAMPER_ARCH_RISE,
    lamps: {
      head: [[0.58, 0.74, 1.84, 0.9], [-0.58, 0.74, 1.84, 0.9]],
      tail: [[0.68, 0.9, -2.27], [-0.68, 0.9, -2.27]],
    },
    // The easter egg: rear-drive, gentle power, half the BW Holf's top speed, lazy steering and lots of
    // wallowy body roll.
    tuning: {
      trackWidth: 2.9, carCircleOffset: 2.3, carGyration: 2.4,
      engineForce: 6500, topSpeed: 26, awdPull: 0, driveFront: 0, gripFront: 1.5, gripRear: 1.7, slideGrip: 0.85,
      frontLatGrip: 0, handbrakeFrontGrip: 0.3, yawResponse: 8, steerRate: 5, steerReturnRate: 5, turnRadiusLow: 6.5,
      rollStiffness: 32, rollDamping: 3.2, rollPerG: 0.1, maxRoll: 0.2, pitchStiffness: 32, pitchDamping: 3.2, pitchPerG: 0.08, maxPitch: 0.16,
    },
  },
]

/** The car you start with. */
export const STARTING_CAR = 'hatch'

export function carById(id: string | null | undefined): CarDef {
  return CARS.find((c) => c.id === id) ?? CARS[0]
}

let base: Tuning | null = null

/** Where a car's wheels sit (its own overrides over the base tuning), without applying its handling. */
export function carGeometry(car: CarDef): { cgToFront: number; cgToRear: number; trackWidth: number; wheelRadius: number } {
  const t = { ...(base ?? tuning), ...car.tuning }
  return { cgToFront: t.cgToFront, cgToRear: t.cgToRear, trackWidth: t.trackWidth, wheelRadius: t.wheelRadius }
}

/** Lay a car's handling over the base tuning (taken the first time, after any ?debug overrides load). */
export function applyCarTuning(car: CarDef): void {
  base ??= { ...tuning }
  Object.assign(tuning, base, car.tuning)
}
