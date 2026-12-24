/**
 * The simulated engine as one Web Audio node (firingOrder/worklet.ts runs it on the audio thread).
 *
 * `ready` stays false where it can't run: AudioWorklet needs https or localhost, so a phone on the Wi-Fi dev
 * server (plain http) has none, and a phone too slow for it gives up. Sound then plays its own simple engine.
 */
import type { EngineId } from './firingOrder/engines'
import workletUrl from './firingOrder/worklet?worker&url'

/** What the game tells the engine each frame. */
export interface EngineDrive {
  rpm: number
  /** Throttle, 0..1. */
  gas: number
  gear: number
  /** Speed as a share of top speed. */
  road: number
  /** A flat-out upshift is cutting the spark. */
  cut: boolean
  /** Bouncing off the rev limiter. */
  limiter: boolean
}

export class EngineVoice {
  ready = false
  private node: AudioWorkletNode | null = null
  private engine: EngineId | null = null
  private running = false
  private p!: Record<keyof EngineDrive | 'on', AudioParam>

  constructor(ctx: AudioContext, out: AudioNode) {
    if (!ctx.audioWorklet) return
    ctx.audioWorklet
      .addModule(workletUrl)
      .then(() => {
        const node = new AudioWorkletNode(ctx, 'firing-order', { numberOfInputs: 0, outputChannelCount: [2] })
        const param = (name: string) => node.parameters.get(name)!
        this.p = {
          rpm: param('rpm'),
          gas: param('gas'),
          gear: param('gear'),
          road: param('road'),
          cut: param('cut'),
          limiter: param('limiter'),
          on: param('on'),
        }
        node.port.onmessage = () => {
          console.warn('Engine sound: this device is too slow for the simulation, using the simple engine.')
          this.fail()
        }
        node.onprocessorerror = () => this.fail()
        node.connect(out)
        this.node = node
        if (this.engine) node.port.postMessage(this.engine)
        this.ready = true
      })
      .catch((e) => console.warn('Engine sound: no simulation, using the simple engine.', e))
  }

  private fail(): void {
    this.ready = false
    this.node?.disconnect()
    this.node = null
  }

  setEngine(id: EngineId): void {
    if (id === this.engine) return
    this.engine = id
    this.node?.port.postMessage(id)
  }

  /** Rest the simulation from context time `at`, once it has faded out. */
  stop(at: number): void {
    if (!this.running || !this.ready) return
    this.running = false
    this.p.on.setValueAtTime(0, at)
  }

  update(d: EngineDrive, t: number): void {
    const p = this.p
    if (!this.running) {
      this.running = true
      p.on.cancelScheduledValues(t)
      p.on.value = 1
    }
    p.rpm.value = d.rpm
    p.gas.value = d.gas
    p.gear.value = d.gear
    p.road.value = d.road
    p.cut.value = d.cut ? 1 : 0
    p.limiter.value = d.limiter ? 1 : 0
  }
}
