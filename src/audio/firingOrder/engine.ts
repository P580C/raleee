/**
 * Engine sound simulation: a TypeScript port of Firing Order by Meenic.
 * https://github.com/Meenic/firing-order  -  Copyright (c) 2026 Meenic, MIT licence
 * (full text: public/licences/firing-order.txt).
 *
 * No samples: each cylinder has a real volume, pressure, temperature and gas mass; valves open by crank
 * angle; fuel burns; pressure waves run along the headers, collectors, mufflers and tailpipes and reflect
 * at every joint. The sound is what comes out of the pipes, the intake and the block.
 *
 * Changed from the original for this game:
 *  - The game owns the revs. The original's clutch, gearbox, tyres and car are left out; follow() holds
 *    the crank to the game's RPM with a firm spring, so each firing pulse still makes it flutter.
 *  - No aircraft (propeller load), no road, wind or tyre noise (sound.ts has its own).
 *  - Loudness calibration is stored with each engine (EngineSpec.levels) instead of run on every start.
 *
 * step() runs 96,000 times a second on the audio thread: nothing in it may allocate.
 */
import type { CylSpec, EngineSpec } from './engines'

/** Output sample rate; the simulation runs at twice that. */
export const RATE = 48000
export const SR = RATE * 2
const DT = 1 / SR
const PI = Math.PI
const PATM = 101325 // Pa
const RGAS = 287 // J/(kg K)
const GAM = 1.33 // heat capacity ratio (hot-gas average)
/** How firmly the crank follows the game's RPM (1/s). */
const FOLLOW = 45
/** Spark cut on and off time while the limiter is held (s). */
const LIMIT_BEAT = 0.035

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)
const smooth01 = (x: number): number => {
  x = clamp(x, 0, 1)
  return x * x * (3 - 2 * x)
}
export const rpmToOmega = (rpm: number): number => (rpm * 2 * PI) / 60

class Rng {
  private s = 0x9e3779b9 | 0
  /** 0..1 */
  uni(): number {
    let s = this.s
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.s = s
    return (s >>> 0) * (1 / 4294967296)
  }
  /** -1..1 */
  bi(): number {
    return this.uni() * 2 - 1
  }
  gauss(): number {
    return (this.uni() + this.uni() + this.uni() + this.uni() - 2) * 1.732
  }
}

/** 6 dB/oct low-pass (and its complement). */
export class OnePole {
  private a = 1
  private z = 0
  set(fc: number, sr = SR): void {
    this.a = 1 - Math.exp((-2 * PI * fc) / sr)
  }
  lp(x: number): number {
    return (this.z += this.a * (x - this.z))
  }
  hp(x: number): number {
    this.z += this.a * (x - this.z)
    return x - this.z
  }
}

class Bandpass {
  private b0 = 1
  private a1 = 0
  private a2 = 0
  private z1 = 0
  private z2 = 0
  set(f: number, q: number): void {
    const w = (2 * PI * f) / SR
    const al = Math.sin(w) / (2 * q)
    const a0 = 1 + al
    this.b0 = al / a0
    this.a1 = (-2 * Math.cos(w)) / a0
    this.a2 = (1 - al) / a0
  }
  run(x: number): number {
    const y = this.b0 * x + this.z1
    this.z1 = this.z2 - this.a1 * y
    this.z2 = -this.b0 * x - this.a2 * y
    return y
  }
}

export class Delay {
  private readonly buf: Float32Array
  private readonly mask: number
  private w = 0
  constructor(maxSamples: number) {
    let n = 16
    while (n < Math.floor(maxSamples) + 8) n <<= 1
    this.buf = new Float32Array(n)
    this.mask = n - 1
  }
  write(x: number): void {
    this.buf[this.w] = x
    this.w = (this.w + 1) & this.mask
  }
  /** `d` samples ago (d >= 1), between samples. */
  read(d: number): number {
    const i = d | 0
    const f = d - i
    return this.buf[(this.w - i) & this.mask] * (1 - f) + this.buf[(this.w - i - 1) & this.mask] * f
  }
}

/** A pipe: one-dimensional pressure waves running both ways. */
class Pipe {
  /** What arrives at the far end / the engine end. */
  outF = 0
  outB = 0
  /** Impedance and admittance. */
  readonly Z: number
  readonly Y: number
  /** Travel time in samples. */
  private readonly D: number
  private readonly fwd: Delay
  private readonly bwd: Delay
  private readonly lossF = new OnePole()
  private readonly lossB = new OnePole()
  private shF = 0

  constructor(len: number, area: number, c: number, rho: number, lossHz: number, private readonly g: number, private readonly steep: number) {
    this.Z = (rho * c) / area
    this.Y = 1 / this.Z
    this.D = Math.max(3, (len / c) * SR)
    this.fwd = new Delay(this.D * 1.5 + 8)
    this.bwd = new Delay(this.D * 1.5 + 8)
    this.lossF.set(lossHz)
    this.lossB.set(lossHz)
  }
  /** `speed`: relative speed of sound (hot gas is faster). */
  arrive(speed: number): void {
    const d = this.D / speed
    // Finite-amplitude waves: crests catch up with troughs and form shock fronts (the rasp).
    const k = clamp(this.outF * 8.9e-6 * this.steep, -0.14, 0.14)
    this.shF += 0.25 * (k - this.shF)
    this.outF = this.lossF.lp(this.fwd.read(Math.max(1, d * (1 - this.shF)))) * this.g
    this.outB = this.lossB.lp(this.bwd.read(Math.max(1, d))) * this.g
  }
  send(inF: number, inB: number): void {
    this.fwd.write(inF)
    this.bwd.write(inB)
  }
}

/** valveFlow()'s second result: the flow entering the pipe (a typed array, so writing it never allocates). */
const pipeFlow = new Float64Array(1)

/**
 * Gas flow through a valve between a volume (cylinder) and the end of a pipe, solved implicitly so it stays
 * stable however far the valve is open. Returns the mass flow out of the volume in kg/s.
 */
function valveFlow(Pc: number, Tc: number, V: number, Pp: number, Tp: number, Z: number, A: number): number {
  if (Pp < 0.1 * PATM) Pp = 0.1 * PATM
  const d = Pc - Pp
  const out = d >= 0
  const Pu = out ? Pc : Pp
  const Pd = out ? Pp : Pc
  const Tu = out ? Tc : Tp
  const rho = Pu / (RGAS * Tu)
  // Volume change on the way through: the gas expands, and takes on the pipe's temperature.
  const rat = Math.min(6, Pu / Pd) * (out ? Tp / Tc : 1)
  const comp = (GAM * Pc * DT) / V
  const Zt = out ? Z * rat + comp : Z + comp * rat
  const k = (2 * A * A) / rho
  let U = 0.5 * (-k * Zt + Math.sqrt(k * k * Zt * Zt + 4 * k * Math.abs(d)))
  U = Math.min(U, 0.67 * A * Math.sqrt(RGAS * Tu)) // choked at sonic speed
  if (!out) {
    pipeFlow[0] = -U
    return (-U * Math.max(0.1 * PATM, Pp - Z * U)) / (RGAS * Tp)
  }
  pipeFlow[0] = U * rat
  return U * rho
}

class Cylinder {
  V = 0
  P = PATM
  T = 400
  /** Gas mass, and how much of it is fresh mixture. */
  m = 0
  mf = 0
  /** Burnt gas pushed back into the intake. */
  back = 0
  Q = 0
  xb = 0
  burnStart = 0
  burnDur = 50
  burning = false
  /** Last exhaust flow. */
  Ux = 0
  /** Each cylinder is a little different. */
  trim = 1
  /** Crankcase pressure (two-stroke). */
  Pcc = PATM
  lastPh = 0
  constructor(
    readonly s: CylSpec,
    readonly header: Header,
    readonly runner: Pipe,
  ) {}
}

class Header {
  U = 0
  Ulast = 0
  constructor(
    readonly pipe: Pipe,
    readonly bank: Bank,
  ) {}
}

class Bank {
  readonly pipes: Pipe[] = []
  readonly heads: Header[] = []
  readonly tip = new OnePole()
  readonly n1 = new OnePole()
  readonly n2 = new OnePole()
  readonly air = new OnePole()
  fuel = 0
  popEnv = 0
  popTail = 0
  popAmp = 0
  popRise = 0
  popTau = 0.002
  panL = 0.7
  panR = 0.7
  pj = 0
  fIn = 0
}

export class Engine {
  // ── Outputs of step(): exhaust (stereo), intake (with the turbo) and the block. ──
  exL = 0
  exR = 0
  intake = 0
  mech = 0

  // ── Controls, set by the game. ──
  /** Throttle, 0..1; a foot takes a moment to travel (spec.pedalTime). */
  gas = 0
  /** Cut the spark (a flat-out upshift): unburnt mixture goes down the pipe. */
  sparkCut = false
  /** Bounce off the rev limiter. */
  limiter = false
  /** Road speed as a share of the car's top speed (straight-cut gear whine). */
  roadSpeed = 0

  private readonly spec: EngineSpec
  private readonly cyls: Cylinder[] = []
  private readonly headers: Header[] = []
  private readonly banks: Bank[] = []
  private readonly duct: Pipe
  private readonly ductTip = new OnePole()
  private readonly inNoise = new OnePole()
  private readonly rng = new Rng()

  // Shaft degrees per cycle; norm scales to four-stroke degrees.
  private readonly cycle: number
  private readonly norm: number
  private readonly Vd: number
  private readonly Vc: number
  private readonly crankR: number
  private readonly rodL: number
  private readonly pistonA: number
  private readonly Aex: number
  private readonly Ain: number
  private readonly Athr: number
  private readonly Vpl: number
  private readonly peakTorque: number
  private readonly exFlowRef: number
  private readonly kOpen: number
  private readonly kClose: number

  /** Crank speed (rad/s), the speed the game wants, and the crank angle (deg). */
  private omega = 0
  private wantOmega = 0
  private thetaDeg = 0
  /** Crank locked to `omega` exactly (calibration and tests). */
  private holdRpm = false
  private pedal = 0
  private thr = 0
  private thrLP = 0
  private idleTrim = 0.02
  private idleAir = 0
  private idleSpark = 1
  private rateLP = 0
  private lastRpm = 0
  private pPlenum = PATM
  private boost = 0
  private turbo = 0
  private exFlow = 0
  private heat = 0.4
  private torqueLP = 0
  private fuelCut = 0
  private overrun = false
  private spark = false
  private limitT = 0
  private lastThr = 0
  private bovPhase = 0
  private bovT = 0
  private bovAmp = 0
  private phTurbo = 0
  private phBlower = 0
  private phGear = 0
  private wob = 0
  private readonly bovLp = new OnePole()
  private readonly bovHp = new OnePole()
  private readonly whLp = new OnePole()
  private clunk = 0
  private tick = 0
  private readonly tickLp = new OnePole()
  private readonly knockHp = new OnePole()
  private readonly mechLp = new OnePole()
  private readonly res = [new Bandpass(), new Bandpass(), new Bandpass()]
  private muteExtras = false
  private gEx = 1
  private gIn = 1
  private gMech = 1

  // Sums over the cylinders in one step.
  private torque = 0
  private knock = 0
  private runnerFlow = 0

  // The loose flap (the Fart Engine).
  private push = 0
  private gut = 0
  private tank = 1
  private flapX = -1
  private flapV = 0
  private flowWas = 0
  private leak = 0
  private grip = 1
  private readonly sway = new OnePole()
  private readonly soft = new OnePole()
  private readonly wet = new OnePole()
  private readonly cheeks = new Bandpass()

  constructor(spec: EngineSpec) {
    this.spec = spec
    const rng = this.rng
    const rotary = spec.kind === 'rotary'
    const twoStroke = spec.kind === 'twoStroke'
    const n = spec.cyl.length
    this.cycle = rotary ? 1080 : twoStroke ? 360 : 720
    this.norm = rotary ? 720 / 1080 : 1
    const breathers = rotary ? n / 3 : n // three faces per rotor
    this.Vd = (spec.litres * 1e-3) / breathers
    this.Vc = this.Vd / (spec.compression - 1)
    const bore = Math.cbrt((4 * this.Vd * spec.boreStroke) / PI)
    this.pistonA = (PI * bore * bore) / 4
    this.crankR = this.Vd / this.pistonA / 2
    this.rodL = this.crankR * 2 * spec.rodRatio
    this.Aex = 0.12 * this.pistonA * spec.breath
    this.Ain = 0.155 * this.pistonA * spec.breath
    // Few cylinders share a throttle poorly (their intake strokes do not overlap), so it must be larger.
    this.Athr = 0.085 * this.pistonA * breathers * spec.breath * Math.pow(Math.max(1, 4 / breathers), 0.7) * (twoStroke ? 1.4 : 1)
    this.Vpl = spec.plenum * 1e-3

    const cEx = 575
    const rhoEx = 0.4
    const cIn = 345
    const rhoIn = 1.19
    const Sh = (PI * spec.headerDia * spec.headerDia) / 4
    const Sr = 0.28 * this.pistonA * spec.breath
    for (const c of spec.cyl) while (this.banks.length <= c.bank) this.banks.push(new Bank())
    const V0 = this.volume(0)
    for (const s of spec.cyl) {
      const trim = 1 + 0.012 * rng.bi()
      // No broadband loss in the runner: it would act as an air leak.
      const runner = new Pipe(spec.runnerLen * (1 + 0.008 * rng.bi()), Sr, cIn, rhoIn, 6500, 1, 0)
      // header -1 = a pipe of its own.
      let header = s.header < 0 ? undefined : this.headers[s.header]
      if (!header) {
        const bank = this.banks[s.bank]
        header = new Header(new Pipe(s.headerLen * (1 + 0.004 * rng.bi()), Sh, cEx * 1.06, rhoEx, 14000, 0.985, spec.steep), bank)
        this.headers.push(header)
        bank.heads.push(header)
      }
      const c = new Cylinder(s, header, runner)
      c.trim = trim
      c.V = V0
      c.m = (PATM * V0) / (RGAS * 400)
      this.cyls.push(c)
    }
    const nb = this.banks.length
    const tipDia = spec.exhaust[spec.exhaust.length - 1][1]
    this.banks.forEach((bk, b) => {
      // Small left/right length differences keep the two tips from sounding cloned.
      for (const [len, dia, lossHz, gain] of spec.exhaust)
        bk.pipes.push(new Pipe(len * (1 + (0.035 * b) / nb), (PI * dia * dia) / 4, cEx * 0.95, rhoEx, lossHz, gain, spec.steep))
      bk.tip.set(clamp((0.18 * cEx) / (tipDia / 2), 800, 9000))
      bk.n1.set(3200)
      bk.n2.set(260)
      bk.air.set(spec.airHz)
      const pan = nb === 1 ? 0 : ((2 * b) / (nb - 1) - 1) * 0.55
      bk.panL = Math.cos(((pan + 1) * PI) / 4)
      bk.panR = Math.sin(((pan + 1) * PI) / 4)
    })

    this.duct = new Pipe(spec.ductLen, this.Athr * 1.7, cIn, rhoIn, 7000, 0.97, 0)
    this.ductTip.set(clamp((0.18 * cIn) / Math.sqrt((this.Athr * 1.7) / PI), 500, 6000))
    this.inNoise.set(3500)
    this.res.forEach((r, i) => r.set(spec.block[i], i === 0 ? 2.2 : 3))
    this.tickLp.set(5500)
    this.knockHp.set(700)
    this.mechLp.set(9000)
    this.kOpen = 1 - Math.exp((-2 * PI * 25) / SR)
    this.kClose = 1 - Math.exp((-2 * PI * (spec.quickShift ? 18 : 11)) / SR)
    this.bovLp.set(5200)
    this.bovHp.set(900)
    this.whLp.set(9000)
    this.sway.set(2.5)
    this.soft.set(2600)
    this.wet.set(3500)
    this.cheeks.set(250, 1.1)

    const perCycle = twoStroke ? 2 : 1
    const shown = spec.litres * (rotary ? 2 : 1)
    this.peakTorque = 95 * shown * perCycle * (1 + 0.8 * spec.boostBar)
    this.exFlowRef = ((shown * 1e-3 * perCycle * 1.1 * spec.redline) / 120) * 0.42
    ;[this.gEx, this.gIn, this.gMech] = spec.levels
    this.omega = this.wantOmega = rpmToOmega(spec.idle)
  }

  /** The revs the game wants. */
  follow(rpm: number): void {
    this.wantOmega = rpmToOmega(rpm)
  }

  get rpm(): number {
    return (this.omega * 60) / (2 * PI)
  }

  /** Dogs or synchros engaging: a clunk through the block, harder under load. */
  gearChange(): void {
    this.clunk = 6 + 9 * clamp(Math.abs(this.torqueLP) / this.peakTorque, 0, 1)
  }

  /** One simulation step (1 / SR s); the result is in exL, exR, intake and mech. */
  step(): void {
    const spec = this.spec
    this.pedal += clamp(this.gas - this.pedal, -DT / (spec.pedalTime * 0.55), DT / spec.pedalTime)
    this.controls()
    const dTheta = this.omega * DT // crank radians this step
    this.thetaDeg += dTheta * (180 / PI)
    if (this.thetaDeg >= this.cycle) this.thetaDeg -= this.cycle

    const gasSpeed = 0.86 + 0.18 * this.heat
    const headers = this.headers
    for (let i = 0; i < headers.length; i++) {
      headers[i].pipe.arrive(gasSpeed)
      headers[i].U = 0
    }
    const banks = this.banks
    for (let i = 0; i < banks.length; i++) {
      const pipes = banks[i].pipes
      for (let k = 0; k < pipes.length; k++) pipes[k].arrive(gasSpeed)
    }

    this.torque = this.knock = this.runnerFlow = 0
    const cyls = this.cyls
    if (spec.kind === 'twoStroke') for (let i = 0; i < cyls.length; i++) this.stepTwoStroke(cyls[i], dTheta)
    else for (let i = 0; i < cyls.length; i++) this.stepFourStroke(cyls[i], dTheta)

    this.stepIntake()
    this.stepExhaust()
    if (spec.flap) this.exL = this.exR = this.flapSound()
    this.stepCrank()
    this.stepMechanical()

    this.exL *= this.gEx * spec.exLevel
    this.exR *= this.gEx * spec.exLevel
    this.intake = this.intake * this.gIn * spec.inLevel + this.blowerSound()
  }

  /**
   * Run flat out on a virtual dyno for a moment and measure each microphone, so exLevel / inLevel / mechLevel
   * mean the same for every engine. Returns the gains to store as EngineSpec.levels (test/engineSound.test.ts).
   */
  static calibrate(spec: EngineSpec): [number, number, number] {
    const t = new Engine({ ...spec, exLevel: 1, inLevel: 1, mechLevel: 1, levels: [1, 1, 1] })
    t.holdRpm = t.muteExtras = true
    t.gas = t.pedal = t.heat = t.turbo = 1
    t.omega = rpmToOmega(spec.redline * 0.7)
    const hL = new OnePole()
    const hR = new OnePole()
    const hI = new OnePole()
    for (const h of [hL, hR, hI]) h.set(35)
    let e = 0
    let i = 0
    let m = 0
    let k = 0
    const warm = Math.floor(SR * 0.45)
    const total = Math.floor(SR * 0.85)
    for (let s = 0; s < total; s++) {
      t.step()
      const a = hL.hp(t.exL)
      const b = hR.hp(t.exR)
      const c = hI.hp(t.intake)
      if (s <= warm) continue
      e += a * a + b * b
      i += c * c
      m += t.mech * t.mech
      k++
    }
    return [1 / Math.sqrt(e / k + 1e-12), 1 / Math.sqrt(i / k + 1e-12), 1 / Math.sqrt(m / k + 1e-12)]
  }

  // ── Geometry ──
  private volume(deg: number): number {
    const a = (deg * PI) / 180
    if (this.spec.kind === 'rotary') return this.Vc + this.Vd * 0.5 * (1 - Math.cos(a))
    const s = this.crankR * Math.sin(a)
    return this.Vc + this.pistonA * (this.crankR + this.rodL - this.crankR * Math.cos(a) - Math.sqrt(this.rodL * this.rodL - s * s))
  }

  /** Opening of a valve (smooth cam) or port (quick, square-ish) at an angle, 0..1. */
  private opening(ph: number, open: number, close: number): number {
    const u = (ph - open) / (close - open)
    if (u <= 0 || u >= 1) return 0
    const s = Math.sin(PI * u)
    return this.spec.kind === 'fourStroke' ? s * s * (1.35 - 0.35 * s * s) : Math.sqrt(s)
  }

  // ── Idle control, limiter, turbo ──
  private controls(): void {
    const spec = this.spec
    const r = this.rpm
    const red = spec.redline
    const want = this.pedal
    this.thrLP += (want > this.thrLP ? this.kOpen : this.kClose) * (want - this.thrLP)

    // Idle governor: bleeds in just enough air (diesel: fuel) to keep the engine turning.
    const err = clamp((spec.idle - r) / spec.idle, -1, 1)
    this.rateLP += ((r - this.lastRpm) / (DT * spec.idle) - this.rateLP) * DT * 12 // idle speeds gained per second
    this.lastRpm = r
    if (!this.holdRpm && r < spec.idle * 2.2 && this.thrLP < 0.03) {
      // The original trims by speed; here the game holds the speed, so trim by the torque it has to add.
      const short = clamp(-this.torqueLP / this.peakTorque, -0.3, 0.4)
      this.idleTrim = clamp(this.idleTrim + short * DT * (spec.diesel ? 0.35 : 0.014) * 4, 0.0005, spec.diesel ? 0.45 : 0.08)
    }
    if (spec.diesel) {
      this.thr = clamp(Math.max(this.thrLP, clamp(this.idleTrim + 0.3 * err, 0, 0.5)), 0, 1)
      this.idleAir = 0
    } else {
      this.thr = clamp(this.thrLP, 0, 1)
      this.idleAir = clamp(this.idleTrim + 0.012 * err - 0.002 * this.rateLP, 0, 0.12)
    }
    this.idleSpark = r < spec.idle * 1.5 && this.thr < 0.05 ? clamp(1 + 2.5 * err, 0.45, 1.25) : 1

    // Rev limiter: cuts the spark in quick bursts for as long as the game holds it.
    this.limitT = this.limiter ? (this.limitT + DT) % (2 * LIMIT_BEAT) : 0
    const limiting = this.limiter && this.limitT < LIMIT_BEAT

    // Overrun: most injected engines stop fuelling when you lift off, and ease it back in near idle.
    this.overrun = want < 0.02 && this.thrLP < 0.08 && !spec.diesel && r > spec.idle * (this.overrun ? 1.5 : 2)
    this.fuelCut = clamp(this.fuelCut + DT * (this.overrun ? 7 : want > 0.02 ? -40 : -4), 0, 1)
    this.spark = !this.sparkCut && !limiting

    if (spec.blown === 'turbo') {
      const drive = clamp(this.exFlow / this.exFlowRef, 0, 1.6)
      const target = Math.min(1, Math.pow(drive, 0.8) * (0.25 + 0.75 * this.thr))
      const tau = (target > this.turbo ? 0.55 : 0.85) * spec.spool
      this.turbo += ((target - this.turbo) * DT) / tau
      this.boost = spec.boostBar * 1e5 * this.turbo * this.turbo
      if (this.lastThr - this.thrLP > 0.35 && this.boost > 0.22e5 && this.bovT <= 0 && spec.bov) {
        this.bovT = spec.bov === 'blowOff' ? 0.55 : 0.95
        this.bovAmp = clamp(this.boost / (spec.boostBar * 1e5), 0, 1)
        this.bovPhase = 0
        if (spec.bov === 'blowOff') this.turbo *= 0.8
      }
      this.lastThr += (this.thrLP - this.lastThr) * DT * 9
    } else if (spec.blown === 'roots') {
      this.boost = spec.boostBar * 1e5 * smooth01(this.thr * 1.3) * clamp((r / red) * 1.8, 0, 1)
    }
    this.heat += (clamp(this.exFlow / this.exFlowRef, 0, 1) - this.heat) * DT * 1.2
  }

  // ── Combustion ──
  /** Once per cycle: how much heat this charge will release and when. */
  private armCombustion(c: Cylinder): void {
    const spec = this.spec
    const rng = this.rng
    const n = clamp(this.rpm / spec.redline, 0, 1)
    const residual = 1 - clamp(c.mf / Math.max(c.m, 1e-9), 0, 1)
    c.burning = false

    if (spec.diesel) {
      if (!this.spark) return
      const full = c.mf * 1.75e6
      c.Q = full * Math.min(1, this.thr) * (1 + spec.burnVar * rng.gauss()) * c.trim
      c.burnStart = -9 - 7 * n
      c.burnDur = 62
      c.burning = c.Q > 0
      c.xb = 0
      c.mf *= 1 - 0.9 * clamp(c.Q / Math.max(full, 1e-9), 0, 1) // oxygen used up
      return
    }
    // Exhaust gas left in the cylinder slows and sometimes kills the burn: a lumpy idle.
    const dil = clamp((residual - 0.16) / 0.4, 0, 1)
    // Combustion is steadier at full load than at idle.
    const load = clamp(this.pPlenum / PATM, 0, 1)
    const steady = 1 - 0.65 * load
    let eff = 1 - 0.45 * dil + (spec.burnVar * steady * 1.4 + 0.16 * dil) * rng.gauss()
    let late = 0
    const fire = this.spark && !(rng.uni() < (dil - 0.62) * 0.9)
    if (fire && this.fuelCut > 0) {
      // On the overrun a crackle tune fires a few cylinders very late, straight into the exhaust.
      if (rng.uni() < spec.crackle * 0.45 * this.fuelCut) {
        late = 48 + 25 * rng.uni()
        eff *= 0.95
      } else if (rng.uni() < this.fuelCut) {
        c.header.bank.fuel += c.mf * spec.crackle * 0.6
        return
      }
    }
    if (!fire) {
      c.header.bank.fuel += c.mf * (0.25 + spec.crackle) // unburnt mixture leaves
      return
    }
    // 2.55 MJ per kg of mixture.
    c.Q = c.mf * 2.55e6 * clamp(eff, 0.1, 1.25) * c.trim * this.idleSpark
    let adv = 9 + 17 * n + 6 * (1 - load) - 6 * dil
    if (spec.boostBar > 0) adv -= (5 * this.boost) / (spec.boostBar * 1e5)
    c.burnStart = -adv + late
    c.burnDur = spec.burnDur * (1 + 0.55 * dil) * (1 + 0.08 * steady * rng.gauss())
    c.burning = true
    c.xb = 0
    c.mf *= 0.02 // burnt: no longer fresh mixture
  }

  /** Heat released this step; `ph` is -360..360 round top dead centre. */
  private burnHeat(c: Cylinder, ph: number): number {
    if (!c.burning || ph < c.burnStart) return 0
    const u = (ph - c.burnStart) / c.burnDur
    let x: number
    if (u >= 1) {
      x = 1
      c.burning = false
    } else if (this.spec.diesel) {
      // Premixed clack, then the slow burn.
      const p = clamp(u / 0.085, 0, 1)
      const share = 0.34 - 0.2 * this.thr
      x = share * p * p * (3 - 2 * p) + (1 - share) * (1 - Math.exp(-4.6 * u))
    } else x = 1 - Math.exp(-6 * u * u * u)
    const dq = c.Q * Math.max(0, x - c.xb)
    c.xb = Math.max(c.xb, x)
    return dq
  }

  /** Shared by all engine types: compression and expansion, heat release, wall losses, crank torque. */
  private compress(c: Cylinder, Vn: number, ph: number, dTheta: number, under: number): void {
    const P0 = c.P
    const r = (Vn - c.V) / Vn
    c.P *= 1 - GAM * r + 0.5 * GAM * (GAM - 1) * r * r
    let dq = this.burnHeat(c, ph)
    c.T = (c.P * Vn) / (c.m * RGAS)
    const hA = 1500 * this.pistonA * (0.25 + c.P * 4e-7) * (0.4 + this.omega * 2.2e-3)
    dq -= hA * (c.T - 460) * DT * 2.2
    c.P += ((GAM - 1) * dq) / Vn
    if (c.P < 3000) c.P = 3000
    if (dTheta > 1e-7) this.torque += ((0.5 * (P0 + c.P) - under) * (Vn - c.V)) / dTheta
    this.knock += c.P - P0
    c.V = Vn
  }

  private exhaustFlow(c: Cylinder, A: number): void {
    if (A <= 1e-9) {
      c.Ux = 0
      return
    }
    const h = c.header
    const Pp = PATM + 2 * h.pipe.outB + h.pipe.Z * (h.Ulast - c.Ux)
    const md = valveFlow(c.P, c.T, c.V, Pp, 850, h.pipe.Z, A)
    // Turbulent jet at the valve.
    const Up = pipeFlow[0] * (1 + 0.04 * this.spec.exNoise * this.rng.bi())
    this.moveMass(c, md, 850, 0)
    c.Ux = Up
    h.U += Up
    this.exFlow += Math.max(0, md) * DT * 6
  }

  /** Move mass across a cylinder boundary (md > 0 leaves). `fresh`: share of incoming gas that can burn. */
  private moveMass(c: Cylinder, md: number, Tin: number, fresh: number): void {
    const dm = md * DT
    if (dm >= 0) {
      const f = Math.min(0.5, dm / c.m)
      c.P -= (GAM * RGAS * c.T * dm) / c.V
      // Two-stroke ports aim the fresh charge away from the exhaust, so mostly burnt gas leaves first.
      const lost = this.spec.kind === 'twoStroke' ? 0.3 : 1
      c.m *= 1 - f
      c.mf = Math.min(c.mf * (1 - f * lost), c.m * 0.97)
    } else {
      c.P -= (GAM * RGAS * Tin * dm) / c.V
      c.m -= dm
      c.mf -= dm * fresh
    }
    c.P = Math.max(c.P, 3000)
    c.T = (c.P * c.V) / (c.m * RGAS)
  }

  // ── Four-stroke piston and rotary ──
  private stepFourStroke(c: Cylinder, dTheta: number): void {
    const spec = this.spec
    let sh = this.thetaDeg - c.s.fireDeg
    if (sh < 0) sh += this.cycle
    const a = sh * this.norm // 0..720, 0 = firing top dead centre
    const ph = a > 360 ? a - 720 : a
    if (c.lastPh < -75 && ph >= -75) this.armCombustion(c)
    if (spec.kind === 'fourStroke') this.valveTicks(c, a)
    c.lastPh = ph

    this.compress(c, this.volume(a), ph, dTheta, PATM)
    this.exhaustFlow(c, this.Aex * this.opening(a, spec.evo, spec.evc))

    c.runner.arrive(1)
    let Up = 0
    const Aiv = this.Ain * this.opening(a, spec.ivo, spec.ivc)
    if (Aiv > 1e-9) {
      const md = valveFlow(c.P, c.T, c.V, PATM + 2 * c.runner.outB, 315, c.runner.Z, Aiv)
      Up = pipeFlow[0]
      this.intakeMass(c, md)
    }
    this.finishRunner(c, Up)
  }

  private intakeMass(c: Cylinder, md: number): void {
    if (md >= 0) {
      c.back += md * DT * (1 - c.mf / c.m)
      this.moveMass(c, md, 315, 1)
    } else {
      const dm = -md * DT
      const burnt = Math.min(c.back, dm) // re-breathes its own exhaust first
      c.back -= burnt
      const share = burnt / Math.max(1e-12, dm)
      this.moveMass(c, md, 315 + 250 * share, 1 - share)
    }
  }

  private finishRunner(c: Cylinder, Up: number): void {
    const p = c.runner
    const inF = p.outB + p.Z * Up
    const inB = this.pPlenum - PATM - p.outF
    this.runnerFlow += (p.outF - inB) * p.Y
    p.send(inF, inB)
  }

  // ── Two-stroke: ports plus crankcase pumping ──
  private stepTwoStroke(c: Cylinder, dTheta: number): void {
    const spec = this.spec
    let a = this.thetaDeg - c.s.fireDeg
    if (a < 0) a += 360
    const ph = a > 180 ? a - 360 : a
    if (c.lastPh < -75 && ph >= -75) this.armCombustion(c)
    c.lastPh = ph

    const Vn = this.volume(a)
    const Vcc = 2.5 * this.Vd - (Vn - this.Vc)
    const VccOld = 2.5 * this.Vd - (c.V - this.Vc)
    c.Pcc *= Math.pow(VccOld / Vcc, 1.35)
    this.compress(c, Vn, ph, dTheta, c.Pcc)
    this.exhaustFlow(c, this.Aex * 2.3 * this.opening(a, spec.evo, 360 - spec.evo))

    // Transfer ports: crankcase to cylinder.
    const At = this.Ain * 1.9 * this.opening(a, spec.ivo, 360 - spec.ivo)
    if (At > 1e-9) {
      const md = valveFlow(c.P, c.T, c.V, c.Pcc, 330, (GAM * c.Pcc * DT) / Vcc, At)
      this.intakeMass(c, md)
      c.Pcc += (GAM * RGAS * 330 * md * DT) / Vcc
    }
    // Reed valve: intake to crankcase, one way only.
    c.runner.arrive(1)
    let Up = 0
    const Pp = PATM + 2 * c.runner.outB
    if (Pp > c.Pcc) {
      const md = valveFlow(c.Pcc, 330, Vcc, Pp, 305, c.runner.Z, this.Ain * 1.1)
      Up = pipeFlow[0]
      c.Pcc -= (GAM * RGAS * 305 * md * DT) / Vcc
    }
    this.finishRunner(c, Up)
  }

  // ── Intake manifold, throttle and air inlet ──
  private stepIntake(): void {
    const duct = this.duct
    duct.arrive(1)
    // The duct's engine end is at the throttle, its far end is the open inlet.
    const open = this.spec.diesel ? 1 : Math.min(1, 0.0004 + this.idleAir + Math.pow(this.thr, 1.7))
    const Pin = PATM + this.boost + 2 * duct.outB
    const md = valveFlow(this.pPlenum, 320, this.Vpl, Pin, 310, duct.Z, this.Athr * open)
    const Ud = pipeFlow[0]
    const Pup = md >= 0 ? this.pPlenum : Pin
    this.pPlenum += ((1.4 * DT) / this.Vpl) * (this.runnerFlow * this.pPlenum - (md / Math.max(1e-3, Pup)) * RGAS * 312 * Pup)
    this.pPlenum = clamp(this.pPlenum, 0.12 * PATM, 6 * PATM)

    const hiss = this.inNoise.lp(this.rng.bi()) * Math.abs(Ud) * duct.Z * 0.05
    const back = -this.ductTip.lp(duct.outF) * 0.96
    this.intake = duct.outF + back + hiss
    duct.send(duct.outB + duct.Z * Ud, back)
  }

  // ── Exhaust system ──
  private stepExhaust(): void {
    const spec = this.spec
    const banks = this.banks
    const nb = banks.length
    let exL = 0
    let exR = 0
    this.exFlow -= this.exFlow * DT * 6
    // The headers meet at the collector.
    for (let i = 0; i < nb; i++) {
      const b = banks[i]
      const p0 = b.pipes[0]
      let num = p0.Y * p0.outB
      let den = p0.Y
      for (let h = 0; h < b.heads.length; h++) {
        const p = b.heads[h].pipe
        num += p.Y * p.outF
        den += p.Y
      }
      b.pj = (2 * num + this.afterfire(b)) / den
      for (let h = 0; h < b.heads.length; h++) {
        const H = b.heads[h]
        H.pipe.send(H.pipe.outB + H.pipe.Z * H.U, b.pj - H.pipe.outF)
        H.Ulast = H.U
      }
      b.fIn = b.pj - p0.outB
    }

    const last = banks[0].pipes.length - 1
    for (let k = 0; k < last; k++) {
      let avg = 0
      for (let i = 0; i < nb; i++) {
        const b = banks[i]
        const p = b.pipes[k]
        const q = b.pipes[k + 1]
        b.pj = (2 * (p.Y * p.outF + q.Y * q.outB)) / (p.Y + q.Y)
        avg += b.pj
      }
      avg /= nb
      const mix = k === spec.crossAfter ? spec.crossMix : 0
      for (let i = 0; i < nb; i++) {
        const b = banks[i]
        const p = b.pipes[k]
        const pj = b.pj + mix * (avg - b.pj)
        p.send(b.fIn, pj - p.outF)
        b.fIn = pj - b.pipes[k + 1].outB
      }
    }
    // The tailpipe tips.
    for (let i = 0; i < nb; i++) {
      const b = banks[i]
      const p = b.pipes[last]
      const back = -b.tip.lp(p.outF) * 0.88
      let nz = b.n1.lp(this.rng.bi())
      nz -= b.n2.lp(nz)
      const rad = b.air.lp(p.outF + back + nz * Math.abs(p.outF - back) * 0.022 * spec.exNoise)
      p.send(b.fIn, back)
      exL += rad * b.panL
      exR += rad * b.panR
    }
    this.exL = exL
    this.exR = exR
  }

  /** Unburnt mixture lighting up in the hot exhaust: the pops and bangs. */
  private afterfire(b: Bank): number {
    const rng = this.rng
    const crackle = this.spec.crackle
    b.fuel -= b.fuel * DT * 1.6
    if (b.popEnv < 0.02) {
      const unit = this.Vd * 1.2
      const f = b.fuel / unit
      if (f > 0.15 && this.heat > 0.12 && rng.uni() < DT * Math.min(f, 6) * 7 * (0.15 + crackle)) {
        b.popAmp = Math.min(f, 4) * (0.25 + rng.uni()) * unit * 55000
        b.popEnv = b.popTail = 1
        b.popRise = 0
        b.popTau = 0.001 + 0.0022 * rng.uni()
        b.fuel *= 0.35
      }
    }
    if (b.popTail <= 1e-4) return 0
    b.popEnv -= (b.popEnv * DT) / b.popTau
    b.popTail -= (b.popTail * DT) / (b.popTau * 4)
    b.popRise += ((1 - b.popRise) * DT) / 0.00012
    // The burning pocket swells, then shrinks again as it cools: a crack, not a thud.
    const swell = (b.popEnv - 0.25 * b.popTail) * b.popRise
    return clamp(b.popAmp * 1.25 * swell, -0.25, 0.6) * (1 + 0.5 * rng.bi())
  }

  // ── A loose flap ──
  /** Gas pressure pushes the flap open, the pressure drops, it slaps shut, and again. */
  private flapSound(): number {
    const rng = this.rng
    const thr = this.thr
    const n = clamp(this.rpm / this.spec.redline, 0, 1)
    this.tank += DT * (thr > 0.05 ? (0.25 - this.tank) / 3 : (1 - this.tank) / 1.2) // a long one runs out of pressure
    if (this.leak > 0) this.leak -= DT
    else if (thr < 0.05 && rng.uni() < DT * 0.35) this.leak = 0.05 + 0.15 * rng.uni()
    const to = Math.sqrt(thr) * (1.3 + 1.7 * this.tank) * (this.spark ? 1 : 0.3) + (this.leak > 0 ? 1.25 : 0)
    this.push += ((to - this.push) * DT) / (to > this.push ? 0.02 : 0.25)

    const tune = (50 + 45 * n) * (0.45 + 0.35 * Math.min(this.push, 3)) * Math.exp(30 * this.sway.lp(rng.bi())) // Hz
    const w = 2 * PI * tune
    const flow = 0.1 * Math.tanh(25 * Math.max(0, this.flapX)) * Math.sqrt(this.gut)
    this.gut = Math.max(0, this.gut + DT * (90 * (this.push - this.gut) - 3500 * flow))
    const shut = this.flapX < 0
    this.flapV += DT * (w * w * (this.gut - this.grip - this.flapX * (shut ? 4 : 1)) - w * (shut ? 1.6 : 0.25) * this.flapV)
    this.flapX += DT * this.flapV
    if (!shut && this.flapX < 0) this.grip = 1 + 0.22 * rng.uni() * (rng.uni() < 0.12 * (1.6 - this.tank) ? 2 : 1)

    const jet = flow * (1 + 0.1 * this.wet.lp(rng.bi()))
    const y = this.soft.lp(((jet - this.flowWas) * SR) / 2000)
    this.flowWas = jet
    return y + 0.7 * this.cheeks.run(y)
  }

  // ── Crankshaft ──
  private stepCrank(): void {
    const spec = this.spec
    const n = this.rpm / spec.redline
    const vol = spec.litres * 1e-3 * (spec.kind === 'rotary' ? 2 : 1)
    const strokes = spec.kind === 'twoStroke' ? 2 * PI : 4 * PI
    let drag = ((0.55 + 0.45 * n + 0.75 * n * n) * 1e5 * spec.friction * vol) / strokes
    if (spec.blown === 'roots') drag += ((0.1 * this.boost * vol) / strokes) * 4
    const T = this.torque - drag
    this.torqueLP += (T - this.torqueLP) * DT * 14
    if (this.holdRpm) return
    // The rest of the car, as a spring to the game's RPM: it takes up the average torque, and only the
    // pulses of each firing are left to speed the crank up and slow it down.
    this.omega = Math.max(0, this.omega + DT * ((T - this.torqueLP) / spec.inertia + FOLLOW * (this.wantOmega - this.omega)))
  }

  // ── Valve train, block, gears ──
  private valveTicks(c: Cylinder, a: number): void {
    const spec = this.spec
    const prev = c.lastPh < 0 ? c.lastPh + 720 : c.lastPh
    const n = 0.25 + this.rpm / spec.redline
    if (prev < spec.ivc && a >= spec.ivc) this.tick += n * n * (0.7 + 0.5 * this.rng.uni())
    if (prev < spec.evc && a >= spec.evc && prev > 90) this.tick += n * n * (0.5 + 0.5 * this.rng.uni())
  }

  private stepMechanical(): void {
    const spec = this.spec
    const rng = this.rng
    const k = this.knockHp.hp(this.knock) * 2.2e-4
    // Let it end: a decay that runs on into denormal numbers slows the audio thread down.
    this.clunk = this.clunk > 1e-9 ? this.clunk * (1 - DT * 420) : 0
    const ex = k + this.tickLp.lp(this.tick * (0.6 + rng.bi())) * 2 + this.clunk * (0.7 + 0.6 * rng.bi())
    this.tick -= this.tick * DT * 2600
    const y = this.res[0].run(ex) * 1.2 + this.res[1].run(ex) + this.res[2].run(ex) * 0.8
    this.mech = this.mechLp.lp(y) * this.gMech * spec.mechLevel
    if (spec.gearWhine > 0 && this.roadSpeed > 0.01 && !this.muteExtras) {
      // Straight-cut gears: pitched by road speed, louder under load.
      this.phGear += this.roadSpeed * rpmToOmega(spec.redline) * 13.7 * DT
      if (this.phGear > 2 * PI) this.phGear -= 2 * PI
      const l = 0.3 + clamp(Math.abs(this.torqueLP) / this.peakTorque, 0, 1)
      this.mech += (Math.sin(this.phGear) + 0.4 * Math.sin(2 * this.phGear)) * spec.gearWhine * l * 0.05 * clamp(this.roadSpeed * 2.5, 0, 1)
    }
  }

  // ── Turbo, blow-off valve, supercharger ──
  private blowerSound(): number {
    const spec = this.spec
    if (this.muteExtras || !spec.blown) return 0
    const rng = this.rng
    this.wob += 0.0006 * (rng.bi() - this.wob)
    let y = 0
    if (spec.blown === 'turbo') {
      const rps = (250 + 2150 * this.turbo) / Math.sqrt(spec.spool) // turbo shaft speed
      this.phTurbo += rps * (1 + 0.05 * this.wob) * DT
      this.phTurbo -= Math.floor(this.phTurbo)
      const lvl = Math.pow(this.turbo, 1.6) * (0.35 + 0.65 * this.thr)
      y += (Math.sin(2 * PI * this.phTurbo) * 0.55 + 0.3 * Math.sin(4 * PI * this.phTurbo)) * lvl * 0.075 * spec.whistle
      y += this.whLp.lp(rng.bi()) * lvl * this.turbo * 0.045 * spec.whistle // compressor rush
      if (this.bovT > 0) {
        this.bovT -= DT
        const nz = this.bovHp.hp(this.bovLp.lp(rng.bi()))
        if (spec.bov === 'blowOff') {
          const t = 0.55 - this.bovT
          y += nz * this.bovAmp * Math.exp(-t * 8.5) * (1 - Math.exp(-t * 220)) * 0.95
        } else {
          // Compressor surge: "stu-tu-tu".
          const t = 0.95 - this.bovT
          this.bovPhase += (27 - 15 * t) * DT
          this.bovPhase -= Math.floor(this.bovPhase)
          const chop = Math.exp(-this.bovPhase * 5.5) * (1 - Math.exp(-this.bovPhase * 60))
          y += nz * this.bovAmp * chop * Math.exp(-t * 2.6) * 1.5
          y += Math.sin(PI * this.phTurbo) * chop * this.bovAmp * Math.exp(-t * 3) * 0.1
        }
      }
    } else {
      // Meshing rotors: pitch locked to the crank, loudness follows boost.
      this.phBlower += (this.omega / (2 * PI)) * 2.15 * 6 * (1 + 0.004 * this.wob) * DT
      this.phBlower -= Math.floor(this.phBlower)
      const p = 2 * PI * this.phBlower
      const lvl = (0.1 + (0.9 * this.boost) / (spec.boostBar * 1e5)) * clamp((this.rpm / spec.redline) * 1.5, 0, 1)
      y += (Math.sin(p) + 0.55 * Math.sin(2 * p + 0.7) + 0.32 * Math.sin(3 * p + 1.9) + 0.15 * Math.sin(4 * p)) * lvl * 0.13 * spec.whistle
    }
    return y
  }
}
