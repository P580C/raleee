/**
 * Runs the engine simulation on the audio thread. The game drives it with AudioParams (no messages per
 * frame, so no allocations) and only posts to change engine. Loaded by engineVoice.ts.
 */
import { Engine, RATE } from './engine'
import { ENGINE_SPECS, type EngineId } from './engines'
import { Studio } from './studio'

// The audio thread's globals, which TypeScript's DOM library leaves out.
declare const sampleRate: number
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

const PARAMS = ['rpm', 'gas', 'gear', 'road', 'cut', 'limiter', 'on'] as const
type Params = Record<(typeof PARAMS)[number], Float32Array>

/** Give up when the simulation takes more than this share of real time... */
const TOO_SLOW = 0.75
/** ...on average over this long (s), this many times running. */
const WINDOW = 1
const STRIKES = 2

class EngineProcessor extends AudioWorkletProcessor {
  static readonly parameterDescriptors = PARAMS.map((name) => ({ name, defaultValue: 0, automationRate: 'k-rate' }))

  private engine: Engine | null = null
  private studio = new Studio()
  private gear = 0
  // Date.now() is the only clock on every browser's audio thread: whole milliseconds, right on average.
  private busy = 0
  private frames = 0
  private strikes = 0

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<EngineId>) => {
      this.engine = new Engine(ENGINE_SPECS[e.data])
      this.studio = new Studio()
      this.gear = 0
    }
  }

  process(_in: Float32Array[][], outputs: Float32Array[][], p: Params): boolean {
    const e = this.engine
    const out = outputs[0]
    // Nobody driving: the simulation rests.
    if (!e || p.on[0] < 0.5) return true
    const start = Date.now()
    e.follow(p.rpm[0])
    e.gas = p.gas[0]
    e.roadSpeed = p.road[0]
    e.sparkCut = p.cut[0] > 0.5
    e.limiter = p.limiter[0] > 0.5
    const gear = Math.round(p.gear[0])
    if (gear !== this.gear) {
      if (this.gear) e.gearChange()
      this.gear = gear
    }
    this.studio.render(e, out[0], out[1])

    this.busy += Date.now() - start
    this.frames += out[0].length
    if (this.frames >= RATE * WINDOW) {
      const load = this.busy / 1000 / (this.frames / sampleRate)
      this.strikes = load > TOO_SLOW ? this.strikes + 1 : 0
      if (this.strikes === STRIKES) this.port.postMessage('slow')
      this.busy = this.frames = 0
    }
    return true
  }
}

registerProcessor('firing-order', EngineProcessor)
