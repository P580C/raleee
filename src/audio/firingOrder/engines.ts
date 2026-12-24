/**
 * The engines, as data for the simulation in engine.ts.
 *
 * Ported from Firing Order by Meenic: https://github.com/Meenic/firing-order
 * Copyright (c) 2026 Meenic, MIT licence (full text: public/licences/firing-order.txt).
 * The last two, groupBFour and flatFour, are Raleee's own, made from its parts.
 *
 * After changing an engine, run its numbers through Engine.calibrate() for new `levels`
 * (test/engineSound.test.ts fails and prints them).
 */

/** One cylinder (or rotor face). `header`: index of a shared header pipe, -1 for its own. */
export interface CylSpec {
  /** Crank angle it fires at (deg). */
  fireDeg: number
  bank: number
  /** Metres. */
  headerLen: number
  header: number
}

/** Length (m), diameter (m), high-frequency loss (Hz), broadband gain (0..1). */
export type PipeSpec = [len: number, dia: number, lossHz: number, gain: number]

export interface EngineSpec {
  name: string
  blurb: string
  kind: 'fourStroke' | 'twoStroke' | 'rotary'
  diesel: boolean
  cyl: CylSpec[]
  litres: number
  boreStroke: number
  compression: number
  rodRatio: number
  idle: number
  redline: number
  /** Crank and flywheel (kg m2). */
  inertia: number
  /** Valve area multiplier. */
  breath: number
  /** Valve timing: exhaust and intake, open and close (deg after firing top dead centre). */
  evo: number
  evc: number
  ivo: number
  ivc: number
  friction: number
  /** How much each combustion differs. */
  burnVar: number
  /** Crank degrees. */
  burnDur: number
  /** The sound comes from a loose flap. */
  flap: boolean
  headerDia: number
  /** Per bank, collector to tip. */
  exhaust: PipeSpec[]
  /** An X-pipe after this exhaust section (-1 = none), and how much it mixes the banks. */
  crossAfter: number
  crossMix: number
  /** Exhaust rasp. */
  steep: number
  /** Turbulence hiss. */
  exNoise: number
  /** Distance to the listener dulls the exhaust. */
  airHz: number
  /** Intake: metres, litres, metres. */
  runnerLen: number
  plenum: number
  ductLen: number
  blown: 'turbo' | 'roots' | null
  boostBar: number
  /** Turbo lag. */
  spool: number
  whistle: number
  /** What the turbo does when you lift: whoosh, or stu-tu-tu. */
  bov: 'blowOff' | 'flutter' | null
  /** Pops on the overrun, 0..1. */
  crackle: number
  exLevel: number
  inLevel: number
  mechLevel: number
  /** Straight-cut gears. */
  gearWhine: number
  /** Structure resonances (Hz). */
  block: [number, number, number]
  /** Changes up flat out with a spark cut, instead of lifting. */
  quickShift: boolean
  /** Seconds to push the throttle right down. */
  pedalTime: number
  /** Loudness of the exhaust, intake and block, from Engine.calibrate(). */
  levels: [number, number, number]
}

const DEFAULTS = {
  kind: 'fourStroke', diesel: false, litres: 2, boreStroke: 1, compression: 10.5, rodRatio: 1.7,
  idle: 850, redline: 6500, inertia: 0.12, breath: 1, evo: 128, evc: 374, ivo: 346, ivc: 588,
  friction: 1, burnVar: 0.03, burnDur: 52, flap: false, headerDia: 0.042, crossAfter: -1, crossMix: 0,
  steep: 1, exNoise: 1, airHz: 11000, runnerLen: 0.32, plenum: 3, ductLen: 0.45,
  blown: null, boostBar: 0, spool: 1, whistle: 1, bov: null, crackle: 0,
  exLevel: 1, inLevel: 0.35, mechLevel: 0.18, gearWhine: 0, block: [850, 1900, 3600], quickShift: false, pedalTime: 0.2,
} satisfies Partial<EngineSpec>

type Given = 'name' | 'blurb' | 'cyl' | 'exhaust' | 'levels'
const engine = (s: Pick<EngineSpec, Given> & Partial<EngineSpec>): EngineSpec => ({ ...(DEFAULTS as Omit<EngineSpec, Given>), ...s })

/** Firing angles (crank deg), one bank index and one header length per cylinder (both repeat). */
const layout = (deg: number[], bank: number[], headerLen: number[]): CylSpec[] =>
  deg.map((fireDeg, i) => ({ fireDeg, bank: bank[i % bank.length], headerLen: headerLen[i % headerLen.length], header: -1 }))
const even = (n: number): number[] => Array.from({ length: n }, (_, i) => (i * 720) / n)
/** Two rotors, three faces each; all faces of a rotor share one exhaust port. */
const rotorFaces = (len0: number, len1: number): CylSpec[] =>
  [0, 1].flatMap((r) => [0, 1, 2].map((f) => ({ fireDeg: r * 180 + f * 360, bank: 0, headerLen: r ? len1 : len0, header: r })))

export const ENGINE_SPECS = {
  muscleV8: engine({
    name: 'Muscle V8',
    blurb: '6.2 L cross-plane, X-pipe, street mufflers',
    // Firing order 1-8-4-3-6-5-7-2: each bank fires unevenly, and that is the burble.
    cyl: layout(even(8), [0, 1, 1, 0, 1, 0, 0, 1], [0.62, 0.78, 0.55, 0.85, 0.7, 0.6, 0.9, 0.66]),
    litres: 6.2, boreStroke: 1.12, idle: 680, redline: 6600, inertia: 0.38,
    evo: 118, evc: 384, ivo: 338, ivc: 598, burnVar: 0.05,
    headerDia: 0.046,
    exhaust: [[1.3, 0.07, 8000, 0.97], [0.9, 0.068, 7000, 0.97], [0.5, 0.15, 2600, 0.93], [0.75, 0.066, 7000, 0.97]],
    crossAfter: 0, crossMix: 0.45, crackle: 0.35, steep: 0.9,
    inLevel: 0.3,
    levels: [0.000736815, 0.00932087, 0.315216],
  }),
  blownV8: engine({
    name: 'Supercharged V8',
    blurb: '6.6 L drag car, open headers, Roots blower',
    cyl: layout(even(8), [0, 1, 1, 0, 1, 0, 0, 1], [0.75, 0.8, 0.7, 0.85, 0.78, 0.72, 0.88, 0.76]),
    litres: 6.6, boreStroke: 1.15, compression: 8.8, idle: 950, redline: 7200, inertia: 0.42,
    evo: 108, evc: 392, ivo: 328, ivc: 604, burnVar: 0.09,
    headerDia: 0.052,
    exhaust: [[0.45, 0.089, 12000, 0.99], [0.35, 0.089, 12000, 0.99]],
    steep: 1.25, exNoise: 1.3, crackle: 0.55,
    blown: 'roots', boostBar: 0.8, inLevel: 0.5, whistle: 1.3,
    levels: [0.000261352, 0.00460167, 0.204627],
  }),
  flatPlaneV8: engine({
    name: 'Flat-plane V8',
    blurb: '4.5 L exotic, 9000 rpm scream',
    cyl: layout(even(8), [0, 1], [0.62, 0.624, 0.628, 0.618, 0.622, 0.63, 0.625, 0.619]),
    litres: 4.5, boreStroke: 1.16, compression: 12.3, idle: 950, redline: 9000, inertia: 0.17,
    breath: 1.2, evo: 122, evc: 380, ivo: 340, ivc: 600,
    headerDia: 0.044,
    exhaust: [[0.85, 0.064, 11000, 0.98], [0.3, 0.115, 5500, 0.95], [0.45, 0.058, 11000, 0.98]],
    crossAfter: 0, crossMix: 0.25, steep: 1.15, crackle: 0.45,
    runnerLen: 0.24, inLevel: 0.42, quickShift: true,
    pedalTime: 0.16,
    levels: [0.00100031, 0.00502057, 0.125128],
  }),
  exoticV10: engine({
    name: 'Exotic V10',
    blurb: '5.2 L, even-firing, two five-cylinder banks',
    cyl: layout(even(10), [0, 1], [0.6, 0.606, 0.612, 0.597, 0.609, 0.603, 0.598, 0.614, 0.607, 0.601]),
    litres: 5.2, boreStroke: 0.91, compression: 12.5, idle: 900, redline: 8700, inertia: 0.19,
    breath: 1.2, evo: 122, evc: 380, ivo: 342, ivc: 600,
    headerDia: 0.042,
    exhaust: [[1.0, 0.066, 10000, 0.98], [0.35, 0.125, 4500, 0.94], [0.5, 0.06, 10000, 0.98]],
    crossAfter: 0, crossMix: 0.35, steep: 1.1, crackle: 0.6,
    inLevel: 0.42, quickShift: true,
    pedalTime: 0.16,
    levels: [0.000655382, 0.00591961, 0.132595],
  }),
  tourerV12: engine({
    name: 'Grand Tourer V12',
    blurb: '6.5 L, silky, six cylinders per side',
    cyl: layout(even(12), [0, 1], [0.575, 0.58, 0.586, 0.572, 0.588, 0.581, 0.577, 0.585, 0.583, 0.574, 0.59, 0.579]),
    litres: 6.5, boreStroke: 1.2, compression: 12, idle: 850, redline: 8500, inertia: 0.24,
    breath: 1.15, evo: 124, evc: 378, ivo: 344, ivc: 596,
    headerDia: 0.042,
    exhaust: [[1.1, 0.066, 10000, 0.98], [0.4, 0.13, 4500, 0.94], [0.55, 0.06, 10000, 0.98]],
    crossAfter: 0, crossMix: 0.2, steep: 1.1, crackle: 0.4,
    inLevel: 0.45,
    pedalTime: 0.17,
    levels: [0.000441738, 0.00680931, 0.115375],
  }),
  grandPrixV10: engine({
    name: 'Grand Prix V10',
    blurb: '3.0 L race engine, 18,500 rpm',
    cyl: layout(even(10), [0, 1], [0.42, 0.421, 0.422, 0.419, 0.42, 0.422, 0.421, 0.419, 0.422, 0.42]),
    litres: 3.0, boreStroke: 2.3, compression: 13, rodRatio: 2.6, idle: 4200, redline: 18500, inertia: 0.036,
    breath: 1.35, evo: 112, evc: 396, ivo: 324, ivc: 612, burnVar: 0.05, burnDur: 60, friction: 1.7,
    headerDia: 0.05,
    exhaust: [[0.22, 0.074, 18000, 0.99], [0.18, 0.078, 18000, 0.99]],
    steep: 1.4, exNoise: 0.8, crackle: 0.5, runnerLen: 0.13, plenum: 9, ductLen: 0.25,
    inLevel: 0.4, mechLevel: 0.14, gearWhine: 0.9, quickShift: true,
    block: [1400, 2900, 5200],
    pedalTime: 0.12,
    levels: [0.000198353, 0.0109895, 0.0510078],
  }),
  flatSix: engine({
    name: 'Air-cooled Flat-six',
    blurb: '3.6 L sports car, raspy, fan and valve clatter',
    cyl: layout(even(6), [0, 1], [0.4, 0.44, 0.52, 0.42, 0.47, 0.5]),
    litres: 3.6, boreStroke: 1.31, compression: 11.3, idle: 850, redline: 7600, inertia: 0.15,
    evo: 122, evc: 380, ivo: 342, ivc: 596, burnVar: 0.045,
    headerDia: 0.044,
    exhaust: [[0.55, 0.06, 9000, 0.97], [0.32, 0.13, 3600, 0.93], [0.35, 0.062, 9000, 0.97]],
    crossAfter: 1, crossMix: 0.6, steep: 1.1, crackle: 0.4,
    inLevel: 0.45, mechLevel: 0.3,
    block: [1100, 2400, 4300],
    levels: [0.000481471, 0.00432444, 0.275215],
  }),
  turboSix: engine({
    name: 'Turbo Straight-six',
    blurb: '3.0 L big single turbo, blow-off valve',
    cyl: layout(even(6), [0], [0.45, 0.42, 0.5, 0.44, 0.52, 0.47]),
    litres: 3.0, boreStroke: 1.0, compression: 8.8, idle: 820, redline: 7800, inertia: 0.2,
    headerDia: 0.044,
    exhaust: [[0.18, 0.055, 3500, 0.82], [1.8, 0.089, 7000, 0.97], [0.45, 0.17, 3000, 0.94], [0.55, 0.089, 8000, 0.97]],
    steep: 1.0, crackle: 0.7, exNoise: 1.2,
    blown: 'turbo', boostBar: 1.4, spool: 1.35, bov: 'blowOff', whistle: 1.2,
    inLevel: 0.4,
    levels: [0.00218578, 0.00776578, 0.151619],
  }),
  rallyFive: engine({
    name: 'Rally Five-cylinder',
    blurb: '2.2 L turbo, offbeat warble, flutter, bangs',
    cyl: layout(even(5), [0], [0.4, 0.52, 0.46, 0.58, 0.43]),
    litres: 2.2, boreStroke: 0.94, compression: 8.0, idle: 1050, redline: 8000, inertia: 0.11,
    evo: 116, evc: 386, ivo: 334, ivc: 600, burnVar: 0.07,
    headerDia: 0.044,
    exhaust: [[0.16, 0.055, 5000, 0.86], [1.7, 0.08, 10000, 0.98], [0.5, 0.076, 10000, 0.98]],
    steep: 1.25, crackle: 1.0, exNoise: 1.2,
    blown: 'turbo', boostBar: 1.5, spool: 1.2, bov: 'flutter', whistle: 1.2,
    inLevel: 0.45, gearWhine: 0.7,
    pedalTime: 0.14,
    levels: [0.00138161, 0.0076752, 0.166079],
  }),
  hotHatch: engine({
    name: 'Hot Hatch Four',
    blurb: '2.0 L naturally aspirated, 8400 rpm',
    cyl: layout(even(4), [0], [0.6, 0.64, 0.62, 0.66]),
    litres: 2.0, boreStroke: 1.0, compression: 11.5, idle: 850, redline: 8400, inertia: 0.105,
    breath: 1.15, evo: 124, evc: 378, ivo: 344, ivc: 598,
    headerDia: 0.042,
    exhaust: [[1.9, 0.06, 8000, 0.97], [0.45, 0.15, 3000, 0.93], [0.4, 0.056, 8000, 0.97]],
    steep: 1.0, crackle: 0.3, inLevel: 0.6,
    levels: [0.00107996, 0.00461285, 0.216573],
  }),
  boxerTurbo: engine({
    name: 'Boxer Four Turbo',
    blurb: '2.5 L, unequal headers, that off-beat rumble',
    // One side's pulses travel almost a metre further before they reach the collector.
    cyl: layout(even(4), [0], [0.5, 0.58, 1.35, 1.48]),
    litres: 2.5, boreStroke: 1.26, compression: 8.4, idle: 780, redline: 6900, inertia: 0.165,
    burnVar: 0.06, headerDia: 0.044,
    exhaust: [[0.22, 0.055, 3500, 0.88], [1.9, 0.076, 6500, 0.97], [0.45, 0.165, 2600, 0.94], [0.45, 0.076, 7000, 0.97]],
    steep: 0.9, crackle: 0.6,
    blown: 'turbo', boostBar: 1.0, spool: 0.9, bov: 'blowOff',
    inLevel: 0.32,
    levels: [0.000453303, 0.00481138, 0.315543],
  }),
  rotary: engine({
    name: 'Twin-rotor Rotary',
    blurb: '1.3 L peripheral port, brapping idle',
    kind: 'rotary',
    cyl: rotorFaces(0.56, 0.62),
    litres: 1.3, compression: 9.4, idle: 1150, redline: 9200, inertia: 0.082, breath: 1.1,
    evo: 112, evc: 380, ivo: 338, ivc: 592, burnVar: 0.08, burnDur: 66,
    headerDia: 0.05,
    exhaust: [[1.7, 0.07, 11000, 0.98], [0.35, 0.12, 6000, 0.95], [0.35, 0.07, 11000, 0.98]],
    steep: 1.4, crackle: 0.8, exNoise: 1.2, inLevel: 0.45, mechLevel: 0.08,
    pedalTime: 0.16,
    levels: [0.000839512, 0.005505, 1.20084],
  }),
  vTwin: engine({
    name: 'Cruiser V-twin',
    blurb: '1.8 L, 45 degree, uneven potato-potato beat',
    // A shared crankpin gives firing gaps of 315 and 405 degrees.
    cyl: layout([0, 315], [0, 0], [0.45, 0.62]),
    litres: 1.8, boreStroke: 0.9, compression: 9.6, idle: 780, redline: 5600, inertia: 0.18,
    evo: 116, evc: 388, ivo: 332, ivc: 604, burnVar: 0.09,
    headerDia: 0.046,
    exhaust: [[0.5, 0.05, 12000, 0.98], [0.45, 0.07, 9000, 0.96], [0.08, 0.054, 12000, 0.99]],
    steep: 1.4, exNoise: 1.5, crackle: 0.35, inLevel: 0.35, mechLevel: 0.22,
    runnerLen: 0.16, plenum: 0.7,
    block: [700, 1500, 3100],
    levels: [0.000283703, 0.00219314, 0.814432],
  }),
  superbike: engine({
    name: 'Superbike Four',
    blurb: '1.0 L, 14,000 rpm, race can',
    cyl: layout(even(4), [0], [0.48, 0.484, 0.478, 0.486]),
    litres: 1.0, boreStroke: 1.55, compression: 13, rodRatio: 2.0, idle: 1300, redline: 14000, inertia: 0.023,
    breath: 1.3, evo: 118, evc: 386, ivo: 334, ivc: 606, friction: 1.4,
    headerDia: 0.036,
    exhaust: [[0.7, 0.052, 13000, 0.98], [0.3, 0.085, 6500, 0.95], [0.08, 0.052, 13000, 0.99]],
    steep: 1.25, crackle: 0.6, runnerLen: 0.15, plenum: 2.2, ductLen: 0.3,
    inLevel: 0.55, quickShift: true,
    block: [1300, 2700, 4800],
    pedalTime: 0.13,
    levels: [0.000392888, 0.0042093, 0.0999629],
  }),
  dirtBike: engine({
    name: 'Two-stroke Dirt Bike',
    blurb: '200 cc single with an expansion chamber',
    kind: 'twoStroke',
    cyl: layout([0], [0], [0.18]),
    litres: 0.2, friction: 1.5, boreStroke: 0.92, compression: 8.5, idle: 1700, redline: 9200, inertia: 0.011,
    breath: 1.6, evo: 86, ivo: 116, burnVar: 0.1, burnDur: 46,
    headerDia: 0.04,
    // Header, diffuser, belly, baffle cone, stinger, silencer.
    exhaust: [[0.2, 0.052, 12000, 0.99], [0.16, 0.078, 12000, 0.99], [0.22, 0.11, 12000, 0.99], [0.1, 0.06, 12000, 0.99], [0.22, 0.026, 12000, 0.98], [0.24, 0.036, 6500, 0.95]],
    steep: 1.2, crackle: 0.25, runnerLen: 0.12, plenum: 0.6, ductLen: 0.25,
    inLevel: 0.4, mechLevel: 0.2, quickShift: true,
    block: [1300, 2800, 5000],
    pedalTime: 0.12,
    levels: [0.000499159, 0.00315062, 0.683252],
  }),
  truckDiesel: engine({
    name: 'Semi-truck Diesel',
    blurb: '13 L turbo six, clatter and whistle',
    diesel: true,
    cyl: layout(even(6), [0], [0.4, 0.45, 0.5, 0.42, 0.48, 0.52]),
    litres: 13, boreStroke: 0.81, compression: 16.5, idle: 600, redline: 2150, inertia: 3.4,
    evo: 126, evc: 372, ivo: 348, ivc: 580, burnVar: 0.05, friction: 1.3,
    headerDia: 0.055,
    exhaust: [[0.25, 0.08, 2600, 0.85], [2.2, 0.127, 5000, 0.97], [0.9, 0.26, 2200, 0.93], [1.6, 0.127, 5000, 0.97]],
    steep: 0.8, blown: 'turbo', boostBar: 1.9, spool: 1.9, whistle: 1.8, plenum: 12,
    inLevel: 0.3, mechLevel: 0.62,
    block: [620, 1450, 2700],
    pedalTime: 0.3,
    levels: [0.00144212, 0.0167585, 0.333229],
  }),
  fart: engine({
    name: 'Fart Engine',
    blurb: '100 cc natural gas single, one loose valve, no muffler',
    kind: 'twoStroke',
    cyl: layout([0], [0], [0.05]),
    litres: 0.1, compression: 7, idle: 1500, redline: 8000, inertia: 0.006, friction: 1.5,
    breath: 1.6, evo: 86, ivo: 116, burnVar: 0.25, burnDur: 60, flap: true,
    headerDia: 0.04,
    exhaust: [[0.1, 0.034, 2600, 0.9], [0.05, 0.045, 2600, 0.9]],
    crackle: 0.4,
    runnerLen: 0.12, plenum: 0.6, ductLen: 0.25, inLevel: 0, mechLevel: 0,
    pedalTime: 0.1,
    levels: [13.2243, 0.00662203, 1.55518],
  }),
  tdi: engine({
    name: '1.9 TDI',
    blurb: '1.9 L pump-injector diesel, clatter and early boost',
    diesel: true,
    cyl: layout(even(4), [0], [0.24, 0.2, 0.21, 0.25]), // fires 1-3-4-2 into a short log manifold
    litres: 1.9, boreStroke: 0.83, compression: 19, idle: 900, redline: 4700, inertia: 0.15,
    breath: 0.85, evo: 128, evc: 372, ivo: 348, ivc: 578, burnVar: 0.05,
    headerDia: 0.036,
    exhaust: [[0.15, 0.045, 2800, 0.84], [1.9, 0.055, 5500, 0.97], [0.5, 0.16, 2400, 0.93], [0.6, 0.054, 6000, 0.97]],
    steep: 0.8, blown: 'turbo', boostBar: 1.2, spool: 0.75, whistle: 1.4,
    inLevel: 0.32, mechLevel: 0.5,
    block: [800, 1750, 3300],
    levels: [0.00257383, 0.00795838, 0.124957],
  }),
  // ── Raleee's own ──
  // Mid-engined Group B: the Hot Hatch Four's layout, with the Rally Five's turbo, open exhaust and bangs.
  groupBFour: engine({
    name: 'Group B Four',
    blurb: '1.8 L turbo, quick-revving, flutter, big bangs',
    cyl: layout(even(4), [0], [0.4, 0.46, 0.43, 0.48]),
    litres: 1.8, compression: 8, idle: 1050, redline: 8200, inertia: 0.085,
    evo: 116, evc: 386, ivo: 334, ivc: 600, burnVar: 0.07,
    headerDia: 0.044,
    exhaust: [[0.16, 0.055, 5000, 0.86], [1.1, 0.076, 10000, 0.98], [0.4, 0.076, 10000, 0.98]],
    steep: 1.3, crackle: 1, exNoise: 1.2,
    blown: 'turbo', boostBar: 1.6, spool: 1, bov: 'flutter', whistle: 1.3,
    inLevel: 0.45, gearWhine: 0.8, quickShift: true, pedalTime: 0.12,
    levels: [0.000774434, 0.00576095, 0.169993],
  }),
  // The Air-cooled Flat-six with two cylinders fewer, low revs, a muffler and no pops.
  flatFour: engine({
    name: 'Air-cooled Flat-four',
    blurb: '1.6 L, low-revving, muffled, fan and valve clatter',
    // Fires 1-4-3-2: two on one side, then two on the other.
    cyl: layout(even(4), [0, 1, 1, 0], [0.4, 0.5, 0.42, 0.52]),
    litres: 1.6, boreStroke: 1.24, compression: 7.8, idle: 850, redline: 4800, inertia: 0.16, burnVar: 0.06,
    headerDia: 0.036,
    exhaust: [[0.4, 0.045, 7000, 0.96], [0.4, 0.13, 3000, 0.92], [0.3, 0.034, 7000, 0.97]],
    crossAfter: 1, crossMix: 0.7, steep: 0.9,
    inLevel: 0.35, mechLevel: 0.32, block: [1100, 2400, 4300],
    levels: [0.000835193, 0.0130044, 2.2657],
  }),
} satisfies Record<string, EngineSpec>

export type EngineId = keyof typeof ENGINE_SPECS
