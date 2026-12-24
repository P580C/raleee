/**
 * Sound: everything is synthesised with Web Audio (no sample files).
 *
 *  - Engine: a physical simulation on the audio thread (engineVoice.ts), ported from Firing Order by Meenic
 *    (https://github.com/Meenic/firing-order, MIT licence). This file gives it the RPM, from the hidden
 *    5-speed gearbox (GEAR_TOPS), so upshifts drop the note; wheelspin, air and slides let it flare towards
 *    the throttle. Pops, turbo flutter and the lumpy tick-over come out of the simulation.
 *  - Simple engine, where the simulation can't run (see engineVoice.ts) or settings.engineSim is off: two
 *    detuned saws and a sub sine through a low-pass, pitched by RPM, with synthesised pops and blow-off. On
 *    cars that have it (CarDef.idleTick), the idling note is chopped into a putt once per revolution.
 *  - Tyres: band-passed noise squeal from the skid strength on tarmac; a gritty crunch on dirt (a loop of
 *    tiny stone clicks, played faster as you roll faster), a soft
 *    hiss on sand and a low rumble Off-road, from the per-wheel ground under the car.
 *  - Wind with speed; rain on the roof as sparse grains of uneven strength over a faint bed, swelling and
 *    easing on two slow, out-of-step LFOs; impacts and landings, countdown beeps, the finish.
 *
 * The context is created on the first tap or key press (mobile autoplay rules) and suspended while the
 * page is hidden. Every node is built once; per frame only AudioParams move (no allocations), and the
 * one-shots (impacts, beeps) make a couple of short-lived nodes each.
 */
import { GEAR_TOPS, type CarState, type Controls } from '../sim/vehicle'
import { tuning as T } from '../tuning'
import { settings } from '../ui/settings'
import { EngineVoice, type EngineDrive } from './engineVoice'
import { ENGINE_SPECS, type EngineId } from './firingOrder/engines'

/** Engine note relative to the true firing frequency (0.72 = 28% lower). */
const PITCH = 0.72

/** The simple engines. */
export type EngineKind = 'rally' | 'v6' | 'midship' | 'aircooled'

interface EngineSound {
  idle: number
  redline: number
  /** Note relative to the rally four (on top of PITCH). */
  pitch: number
  /** Second saw's frequency as a multiple of the firing note (1.5 = a fifth up; below 1 = a deep growl). */
  harm: number
  /** How fast the revs climb and fall (1/s). */
  rise: number
  fall: number
  filterBase: number
  filterRev: number
  filterLoad: number
  gain: number
  /** Exhaust pop volume (0 = no pops, blow-off or limiter: a calm engine). */
  bang: number
}

const ENGINES: Record<EngineKind, EngineSound> = {
  // Revvy rally four (the coupe and the Mini).
  rally: { idle: 950, redline: 7400, pitch: 1, harm: 1.5, rise: 9, fall: 5, filterBase: 260, filterRev: 1500, filterLoad: 1400, gain: 1, bang: 1 },
  // Lower, lazier V6 (the Camper Van): 20% lower, revs out sooner, a deeper growl under the note.
  v6: { idle: 850, redline: 6000, pitch: 0.8, harm: 0.75, rise: 7, fall: 4, filterBase: 230, filterRev: 1200, filterLoad: 1200, gain: 1.05, bang: 1 },
  // Mid-engined Group B: the rally note, revving much quicker, with big bangs.
  midship: { idle: 1000, redline: 7800, pitch: 1, harm: 1.5, rise: 16, fall: 9, filterBase: 280, filterRev: 1600, filterLoad: 1500, gain: 1, bang: 1.8 },
  // Lazy air-cooled flat four (the BW Holf): low revs, muffled.
  aircooled: { idle: 800, redline: 4400, pitch: 1, harm: 1.5, rise: 9, fall: 5, filterBase: 170, filterRev: 520, filterLoad: 420, gain: 1.15, bang: 0 },
}
/** Gravel make-up gain: the click loop measures 2.2x quieter (RMS, through its filters) than the old plain noise. */
const GRAVEL_LEVEL = 2.2
/** Depth of the tick-over putt at full idle. */
const PUTT_DEPTH = 0.42
/** Level of the simulated engine, off and on the throttle (its own level control evens out the rest). */
const SIM_LEVEL = 0.8
const SIM_LOAD = 0.32
/** Smoothing time constant for continuous sounds (s). */
const TC = 0.04

export class Sound {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private noise!: AudioBuffer

  // Engine
  private engGain!: GainNode
  private engFilter!: BiquadFilterNode
  private saw1!: OscillatorNode
  private saw2!: OscillatorNode
  private sub!: OscillatorNode
  /** Tick-over putt: a once-per-revolution amplitude chop, only at idle on cars that have it. */
  private puttLfo!: OscillatorNode
  private puttDepth!: GainNode
  private puttAmp!: GainNode
  private eng = ENGINES.rally
  private engKind: EngineKind = 'rally'
  private idleTick = false
  /** The simulated engine, and which one. */
  private voice: EngineVoice | null = null
  private simGain!: GainNode
  private simId: EngineId = 'rallyFive'
  /** ?debug: hear this engine in every car. */
  private simOverride: EngineId | null = null
  private readonly drive: EngineDrive = { rpm: 0, gas: 0, gear: 1, road: 0, cut: false, limiter: false }
  // Ground and air (all from one looping noise source)
  private squealGain!: GainNode
  private squealFilter!: BiquadFilterNode
  private gravelGain!: GainNode
  private gravelSrc!: AudioBufferSourceNode
  private sandGain!: GainNode
  private grassGain!: GainNode
  private windGain!: GainNode
  private rainGain!: GainNode

  private rpm = ENGINES.rally.idle
  private gear = 1
  /** Time left in the upshift throttle cut (s). */
  private shiftCut = 0
  private lastThrottle = 0
  /** When the last downshift crackled (context time): no repeats while hovering at a shift point. */
  private lastDownshift = -1
  private active = false
  private rain = 0

  constructor() {
    const unlock = () => {
      this.ensure()
      if (this.ctx && this.ctx.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true)
        window.removeEventListener('keydown', unlock, true)
      }
    }
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return
      if (document.hidden) void this.ctx.suspend()
      else if (settings.sound) void this.ctx.resume()
    })
  }

  /** Create (or resume) the audio graph; must first run inside a user gesture. */
  private ensure(): void {
    if (!settings.sound) return
    if (this.ctx) {
      if (this.ctx.state !== 'running' && !document.hidden) void this.ctx.resume()
      return
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    // The engine simulation runs at 48 kHz; the browser converts for hardware that doesn't.
    const ctx = new Ctx({ sampleRate: 48000 })
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = 0.8
    // A gentle compressor keeps impacts from clipping on phone speakers.
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 4
    this.master.connect(comp).connect(ctx.destination)

    // Two seconds of white noise, looped by every noise voice.
    const len = ctx.sampleRate * 2
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = this.noise.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1

    // ── Engine ──
    this.engFilter = ctx.createBiquadFilter()
    this.engFilter.type = 'lowpass'
    this.engFilter.Q.value = 3
    this.engGain = ctx.createGain()
    this.engGain.gain.value = 0
    // A little drive for grit.
    const shaper = ctx.createWaveShaper()
    const curve = new Float32Array(256)
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1
      curve[i] = Math.tanh(x * 2.2)
    }
    shaper.curve = curve
    const mix = ctx.createGain()
    mix.gain.value = 0.5
    this.saw1 = ctx.createOscillator()
    this.saw1.type = 'sawtooth'
    this.saw2 = ctx.createOscillator()
    this.saw2.type = 'sawtooth'
    this.saw2.detune.value = 9
    this.sub = ctx.createOscillator()
    this.sub.type = 'sine'
    const subGain = ctx.createGain()
    subGain.gain.value = 1.4
    this.saw1.connect(mix)
    this.saw2.connect(mix)
    this.sub.connect(subGain).connect(mix)
    // Putt: a falling saw at the revolution rate pulls the gain down between pulses (sharp attack, decay).
    this.puttAmp = ctx.createGain()
    this.puttAmp.gain.value = 1
    this.puttLfo = ctx.createOscillator()
    this.puttLfo.type = 'sawtooth'
    this.puttLfo.frequency.value = 13
    this.puttDepth = ctx.createGain()
    this.puttDepth.gain.value = 0
    this.puttLfo.connect(this.puttDepth).connect(this.puttAmp.gain)
    this.puttLfo.start()
    mix.connect(shaper).connect(this.engFilter).connect(this.puttAmp).connect(this.engGain).connect(this.master)
    this.saw1.start()
    this.saw2.start()
    this.sub.start()

    this.simGain = ctx.createGain()
    this.simGain.gain.value = 0
    this.simGain.connect(this.master)
    this.voice = new EngineVoice(ctx, this.simGain)
    this.voice.setEngine(this.simOverride ?? this.simId)

    // ── Noise voices ──
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    src.loop = true
    src.start()
    const voice = (type: BiquadFilterType, freq: number, q: number): [GainNode, BiquadFilterNode] => {
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.value = freq
      f.Q.value = q
      const g = ctx.createGain()
      g.gain.value = 0
      src.connect(f).connect(g).connect(this.master)
      return [g, f]
    }
    ;[this.squealGain, this.squealFilter] = voice('bandpass', 1100, 9)
    this.buildGravel(ctx)
    ;[this.sandGain] = voice('lowpass', 900, 0.5)
    ;[this.grassGain] = voice('lowpass', 220, 1)
    ;[this.windGain] = voice('lowpass', 500, 0.3)
    this.buildRain(ctx)
  }

  /** Gravel: a loop of dense, uneven stone clicks (1-3 ms grains, mostly small, the odd sharp one) over a
   *  faint bed, band-passed bright and a little driven, so it crunches and grits rather than hisses. */
  private buildGravel(ctx: AudioContext): void {
    const sr = ctx.sampleRate
    const len = sr * 3
    const buf = ctx.createBuffer(1, len, sr)
    const d = buf.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.05
    const grains = 3 * 1400
    for (let g = 0; g < grains; g++) {
      const at = Math.floor(Math.random() * len)
      const a = 0.12 + 0.88 * Math.random() ** 4
      const glen = Math.floor(sr * (0.001 + Math.random() * 0.002))
      for (let k = 0; k < glen; k++) d[(at + k) % len] += (Math.random() * 2 - 1) * a * Math.exp((-6 * k) / glen)
    }
    for (let i = 0; i < len; i++) d[i] = Math.tanh(d[i] * 1.6)
    this.gravelSrc = ctx.createBufferSource()
    this.gravelSrc.buffer = buf
    this.gravelSrc.loop = true
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 1500
    bp.Q.value = 0.6
    const low = ctx.createBiquadFilter()
    low.type = 'lowshelf'
    low.frequency.value = 400
    low.gain.value = 6
    this.gravelGain = ctx.createGain()
    this.gravelGain.gain.value = 0
    this.gravelSrc.connect(bp).connect(low).connect(this.gravelGain).connect(this.master)
    this.gravelSrc.start()
  }

  /** Rain: a loop of sparse grains (a few ms of noise each, mostly quiet, the odd louder one) over a faint
   *  bed, high-passed, and a swell from two slow LFOs so it never sits at one level. */
  private buildRain(ctx: AudioContext): void {
    const sr = ctx.sampleRate
    const len = sr * 5
    const buf = ctx.createBuffer(1, len, sr)
    const d = buf.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.04
    const grains = 5 * 110
    for (let g = 0; g < grains; g++) {
      const at = Math.floor(Math.random() * len)
      const a = 0.15 + 0.85 * Math.random() ** 3
      const glen = Math.floor(sr * (0.002 + Math.random() * 0.005))
      for (let k = 0; k < glen; k++) d[(at + k) % len] += (Math.random() * 2 - 1) * a * Math.exp((-5 * k) / glen)
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 1400
    hp.Q.value = 0.5
    const swell = ctx.createGain()
    swell.gain.value = 0.6
    for (const [f, depth] of [
      [0.11, 0.25],
      [0.29, 0.15],
    ]) {
      const lfo = ctx.createOscillator()
      lfo.frequency.value = f
      const g = ctx.createGain()
      g.gain.value = depth
      lfo.connect(g).connect(swell.gain)
      lfo.start()
    }
    this.rainGain = ctx.createGain()
    this.rainGain.gain.value = 0
    src.connect(hp).connect(swell).connect(this.rainGain).connect(this.master)
    src.start()
  }

  /** Sound on or off (the setting); off suspends the context. */
  setEnabled(on: boolean): void {
    if (on) this.ensure()
    else if (this.ctx) void this.ctx.suspend()
  }

  /** The engine for the car being driven: the simulated one, and the simple one that stands in for it. */
  setEngine(sim: EngineId, kind: EngineKind, idleTick = false): void {
    this.simId = sim
    this.voice?.setEngine(this.simOverride ?? sim)
    this.engKind = kind
    this.eng = ENGINES[kind]
    this.idleTick = idleTick
  }

  /** ?debug: put any engine in the car (null = the car's own). */
  overrideEngine(id: EngineId | null): void {
    this.simOverride = id
    this.voice?.setEngine(id ?? this.simId)
  }

  /** How hard it's raining, 0..1 (the roof patter). */
  setRain(amount: number): void {
    this.rain = amount
  }

  /** No car sounds (menu, editor): everything fades out. */
  silence(): void {
    if (!this.ctx || !this.active) return
    this.active = false
    const t = this.ctx.currentTime
    for (const g of [this.engGain, this.simGain, this.squealGain, this.gravelGain, this.sandGain, this.grassGain, this.windGain, this.rainGain])
      g.gain.setTargetAtTime(0, t, 0.15)
    this.voice?.stop(t + 1)
  }

  /** Per frame while driving: the car's state and the controls. */
  update(dt: number, s: CarState, c: Controls): void {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    this.active = true
    const t = ctx.currentTime
    const speed = s.speed
    const top = T.topSpeed

    // ── RPM: from the gear and road speed, flaring towards the throttle when the tyres aren't holding it.
    const g = Math.max(1, Math.min(GEAR_TOPS.length, s.gear))
    if (g > this.gear && c.throttle > 0.3) this.shiftCut = 0.09
    // Downshifts at speed: the turbo dumps its boost and the exhaust crackles.
    const sim = settings.engineSim && !!this.voice?.ready
    const E = this.eng
    const S = ENGINE_SPECS[this.simOverride ?? this.simId]
    const IDLE_RPM = sim ? S.idle : E.idle
    const REDLINE = sim ? S.redline : E.redline
    // The simulation makes its own pops and blow-off.
    const calm = sim || E.bang <= 0
    if (!calm && g < this.gear && speed > 8 && t - this.lastDownshift > 0.5) {
      this.lastDownshift = t
      this.downshift(t, Math.min(1, speed / top + 0.3))
    }
    this.gear = g
    const gearTop = GEAR_TOPS[g - 1] * top
    const roadRpm = IDLE_RPM + (speed / gearTop) * (REDLINE - IDLE_RPM) * 0.92
    const slip = s.grounded ? Math.max(s.skidR, s.driftAmt * 0.6) : 1
    const freeRpm = IDLE_RPM + c.throttle * (REDLINE - IDLE_RPM) * (speed < 2 ? 0.75 : 1)
    let want = Math.max(roadRpm, roadRpm + (freeRpm - roadRpm) * slip * 0.6)
    if (speed < 3) want = Math.max(want, freeRpm * 0.9)
    want = Math.min(REDLINE, want)
    // The engine revs up quicker than it falls.
    const rate = want > this.rpm ? E.rise : E.fall
    this.rpm += (want - this.rpm) * Math.min(1, rate * dt)
    // Limiter buzz at the redline.
    const limiting = (sim ? S.crackle > 0 : !calm) && this.rpm > REDLINE * 0.97 && c.throttle > 0.5
    const limiter = limiting && Math.sin(t * 90) > 0 ? 0.6 : 1

    this.shiftCut = Math.max(0, this.shiftCut - dt)
    const load = this.shiftCut > 0 ? 0.1 : c.throttle
    // Four cylinders fire twice per revolution; PITCH lowers the whole note.
    const fire = (this.rpm / 60) * 2 * PITCH * E.pitch
    this.saw1.frequency.setTargetAtTime(fire, t, TC)
    this.saw2.frequency.setTargetAtTime(fire * E.harm, t, TC)
    this.sub.frequency.setTargetAtTime(fire * 0.5, t, TC)
    this.puttLfo.frequency.setTargetAtTime(this.rpm / 60, t, TC)
    // Tick-over: full at idle off the throttle, gone as soon as you accelerate or the revs climb.
    const idling = this.idleTick ? (1 - Math.min(1, c.throttle * 4)) * (1 - Math.min(1, ((this.rpm - IDLE_RPM) / (REDLINE - IDLE_RPM)) * 6)) : 0
    const d = PUTT_DEPTH * Math.max(0, idling)
    // gain = (1 - d) - d * saw: peaks at 1 on each putt, falls to 1 - 2d before the next.
    this.puttAmp.gain.setTargetAtTime(1 - d, t, 0.03)
    this.puttDepth.gain.setTargetAtTime(-d, t, 0.03)
    const r = (this.rpm - IDLE_RPM) / (REDLINE - IDLE_RPM)
    this.engFilter.frequency.setTargetAtTime(E.filterBase + r * E.filterRev + load * E.filterLoad, t, TC)
    this.engGain.gain.setTargetAtTime(sim ? 0 : (0.13 + load * 0.12 + r * 0.06) * limiter * E.gain, t, TC)
    if (sim) {
      const d = this.drive
      const cut = this.shiftCut > 0
      d.rpm = this.rpm
      // A close-ratio box changes up flat out on a spark cut; any other lifts.
      d.cut = cut && S.quickShift
      d.gas = cut && !S.quickShift ? 0 : c.throttle
      d.gear = g
      d.road = Math.min(1, speed / top)
      d.limiter = limiting
      this.voice!.update(d, t)
    } else this.voice?.stop(t + 0.3)
    this.simGain.gain.setTargetAtTime(sim ? SIM_LEVEL + load * SIM_LOAD : 0, t, TC)

    // A crackle of pops on lifting off at high revs: more the higher the revs.
    if (!calm && this.lastThrottle > 0.7 && c.throttle < 0.1 && r > 0.55 && Math.random() < 0.7)
      this.crackle(t + 0.05 + Math.random() * 0.06, 3 + Math.floor(Math.random() * (2 + 4 * r)))
    this.lastThrottle = c.throttle

    // ── Ground under the wheels.
    let loose = 0
    let sand = 0
    let grass = 0
    for (let w = 0; w < 4; w++) {
      loose += s.wheelLoose[w]
      sand += s.wheelLoose[w] * s.wheelSand[w]
      grass += s.wheelLoose[w] * s.wheelGrass[w]
    }
    loose /= 4
    sand /= 4
    grass /= 4
    const dirt = Math.max(0, loose - sand - grass)
    const tarmac = 1 - loose
    const on = s.grounded ? 1 : 0
    const roll = Math.min(1, speed / 25)
    const slide = Math.max(s.skidF, s.skidR)

    this.squealGain.gain.setTargetAtTime(on * tarmac * slide * slide * 0.22, t, TC)
    this.squealFilter.frequency.setTargetAtTime(900 + slide * 500 + Math.min(speed, 40) * 4, t, TC)
    // 20% quieter than the old smooth crunch (0.12 / 0.25), but grittier; the clicks speed up with the roll.
    this.gravelGain.gain.setTargetAtTime(on * dirt * (roll * 0.096 + slide * 0.2) * GRAVEL_LEVEL, t, TC)
    this.gravelSrc.playbackRate.setTargetAtTime(0.75 + roll * 0.5 + slide * 0.2, t, 0.1)
    this.sandGain.gain.setTargetAtTime(on * sand * (roll * 0.1 + slide * 0.15), t, TC)
    this.grassGain.gain.setTargetAtTime(on * grass * roll * 0.5, t, TC)
    this.windGain.gain.setTargetAtTime(Math.min(1, speed / top) ** 2 * 0.1 + (s.grounded ? 0 : 0.04), t, 0.1)
    this.rainGain.gain.setTargetAtTime(this.rain * 0.09, t, 0.3)
  }

  /** A thud and crunch, from an impact or landing (m/s). */
  impact(strength: number, landing = false): void {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    const t = ctx.currentTime
    const k = Math.min(1, strength / 14)
    // Low thump.
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(landing ? 90 : 120, t)
    o.frequency.exponentialRampToValueAtTime(40, t + 0.18)
    const og = ctx.createGain()
    og.gain.setValueAtTime(0.25 + k * 0.5, t)
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.25)
    o.connect(og).connect(this.master)
    o.start(t)
    o.stop(t + 0.3)
    if (landing && k < 0.5) return
    // Crunch.
    const n = ctx.createBufferSource()
    n.buffer = this.noise
    n.playbackRate.value = 0.6 + Math.random() * 0.3
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = landing ? 500 : 1400
    f.Q.value = 0.7
    const ng = ctx.createGain()
    ng.gain.setValueAtTime(0.15 + k * 0.45, t)
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12 + k * 0.25)
    n.connect(f).connect(ng).connect(this.master)
    n.start(t, Math.random())
    n.stop(t + 0.5)
  }

  /** A downshift: a blow-off flutter, then a few pops. `k` 0..1 scales how much. */
  private downshift(t: number, k: number): void {
    const ctx = this.ctx!
    // Blow-off: a breathy, fluttering hiss falling away.
    const n = ctx.createBufferSource()
    n.buffer = this.noise
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 1.2
    bp.frequency.setValueAtTime(3200, t)
    bp.frequency.exponentialRampToValueAtTime(1300, t + 0.3)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.16 * k, t + 0.015)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32)
    // Flutter: the valve chattering, ~28 Hz.
    const flutter = ctx.createOscillator()
    flutter.frequency.value = 26 + Math.random() * 6
    const fd = ctx.createGain()
    fd.gain.value = 0.5
    const am = ctx.createGain()
    am.gain.value = 0.6
    flutter.connect(fd).connect(am.gain)
    n.connect(bp).connect(am).connect(g).connect(this.master)
    n.start(t, Math.random())
    n.stop(t + 0.35)
    flutter.start(t)
    flutter.stop(t + 0.35)
    // Pops.
    const pops = 2 + Math.floor(Math.random() * (1 + 2 * k))
    this.crackle(t + 0.04, pops)
  }

  /** A burst of exhaust pops on lift-off: badabadabadum, irregular and dying away. */
  private crackle(at: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.pop(at, (1 - (i / count) * 0.6) * this.eng.bang)
      at += 0.045 + Math.random() * 0.06
    }
  }

  /**
   * Exhaust pop: a bang, not a puff. A sharp broadband crack (a few ms) over a short thump whose
   * pitch drops fast, so it reads as a detonation in the pipe.
   */
  private pop(at: number, v = 1): void {
    const ctx = this.ctx!
    v *= 0.8 + Math.random() * 0.4
    // Crack: bright noise, near-instant attack, gone in ~25 ms.
    const n = ctx.createBufferSource()
    n.buffer = this.noise
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 700
    const cg = ctx.createGain()
    cg.gain.setValueAtTime(0.55 * v, at)
    cg.gain.exponentialRampToValueAtTime(0.001, at + 0.025 + Math.random() * 0.01)
    n.connect(hp).connect(cg).connect(this.master)
    n.start(at, Math.random())
    n.stop(at + 0.04)
    // Thump: a falling sine for the body of the bang.
    const o = ctx.createOscillator()
    o.type = 'sine'
    const f0 = 170 + Math.random() * 70
    o.frequency.setValueAtTime(f0, at)
    o.frequency.exponentialRampToValueAtTime(f0 * 0.3, at + 0.05)
    const og = ctx.createGain()
    og.gain.setValueAtTime(0.5 * v, at)
    og.gain.exponentialRampToValueAtTime(0.001, at + 0.07)
    o.connect(og).connect(this.master)
    o.start(at)
    o.stop(at + 0.08)
  }

  /** Countdown: a short beep on 3, 2, 1 and a higher, longer one on GO (beat 0). */
  beep(beat: number): void {
    const go = beat === 0
    this.tone(go ? 1320 : 660, go ? 0.45 : 0.16, 0.16)
  }

  /** A checkpoint split: up for faster, down for slower. */
  split(faster: boolean | null): void {
    this.tone(faster === false ? 520 : 880, 0.09, 0.08)
    if (faster !== null) this.tone(faster ? 1175 : 390, 0.12, 0.08, 0.09)
  }

  /** Crossing the finish line: a rising arpeggio. */
  finish(): void {
    ;[523, 659, 784, 1047].forEach((f, i) => this.tone(f, i === 3 ? 0.5 : 0.12, 0.12, i * 0.1))
  }

  private tone(freq: number, dur: number, vol: number, delay = 0): void {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    const t = ctx.currentTime + delay
    const o = ctx.createOscillator()
    o.type = 'square'
    o.frequency.value = freq
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(vol, t + 0.005)
    g.gain.setValueAtTime(vol, t + dur - 0.03)
    g.gain.linearRampToValueAtTime(0, t + dur)
    o.connect(g).connect(this.master)
    o.start(t)
    o.stop(t + dur + 0.02)
  }
}
