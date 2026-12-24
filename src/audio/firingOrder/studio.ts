/**
 * The microphone: mixes an Engine's signals the way they sound from outside the car, brings the 96 kHz
 * simulation down to 48 kHz, adds the ground reflection and a small space, and rides the level.
 *
 * A TypeScript port of part of Firing Order by Meenic (its "Outside" microphone).
 * https://github.com/Meenic/firing-order  -  Copyright (c) 2026 Meenic, MIT licence
 * (full text: public/licences/firing-order.txt).
 */
import { Delay, type Engine, OnePole, RATE } from './engine'

const TAPS = 47
const WET = 0.16
const ROOM = [0.0297, 0.0371, 0.0411, 0.0437].map((s) => s * RATE)

/** Clean to 0.6, then rounds off. */
function limit(x: number): number {
  const a = Math.abs(x)
  if (a <= 0.6) return x
  const y = 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38)
  return x < 0 ? -y : y
}

export class Studio {
  /** Half-band low-pass. */
  private readonly fir = new Float64Array(TAPS)
  // The last TAPS samples of the left and right mix, stored twice over so the filter never has to wrap.
  private readonly histL = new Float64Array(TAPS * 2)
  private readonly histR = new Float64Array(TAPS * 2)
  private pos = 0
  private readonly room = ROOM.map((n) => new Delay(n))
  private readonly roomLp = ROOM.map(() => new OnePole())
  private readonly f = new Float64Array(4)
  private readonly groundL = new Delay(400)
  private readonly groundR = new Delay(400)
  private readonly dcL = new OnePole()
  private readonly dcR = new OnePole()
  private env = 0
  private gain = 0.3

  constructor() {
    for (const lp of this.roomLp) lp.set(2600, RATE)
    this.dcL.set(30, RATE)
    this.dcR.set(30, RATE)
    let sum = 0
    for (let i = 0; i < TAPS; i++) {
      const x = i - (TAPS - 1) / 2
      const w = (2 * Math.PI * i) / (TAPS - 1)
      const h = (x === 0 ? 0.46 : Math.sin(Math.PI * 0.46 * x) / (Math.PI * x)) * (0.42 - 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w))
      this.fir[i] = h
      sum += h
    }
    for (let i = 0; i < TAPS; i++) this.fir[i] /= sum
  }

  /** Run the engine and fill `outL` and `outR` (48 kHz). */
  render(e: Engine, outL: Float32Array, outR: Float32Array): void {
    const { fir, histL, histR, f, room, roomLp } = this
    for (let n = 0; n < outL.length; n++) {
      for (let k = 0; k < 2; k++) {
        e.step()
        const both = 0.55 * e.intake + 0.8 * e.mech
        histL[this.pos] = histL[this.pos + TAPS] = e.exL + both
        histR[this.pos] = histR[this.pos + TAPS] = e.exR + both
        this.pos = this.pos + 1 === TAPS ? 0 : this.pos + 1
      }
      let L = 0
      let R = 0
      for (let i = 0; i < TAPS; i++) {
        L += fir[i] * histL[this.pos + i]
        R += fir[i] * histR[this.pos + i]
      }
      // Reflection off the ground, then a small diffuse space.
      this.groundL.write(L)
      this.groundR.write(R)
      L += 0.3 * this.groundL.read(173)
      R += 0.3 * this.groundR.read(191)
      let sum = 0
      for (let i = 0; i < 4; i++) {
        f[i] = roomLp[i].lp(room[i].read(ROOM[i])) * 0.8
        sum += f[i]
      }
      for (let i = 0; i < 4; i++) room[i].write((i & 1 ? R : L) * 0.5 + f[i] - 0.5 * sum)
      L = this.dcL.hp(L + WET * (f[0] + f[2] - f[3]) * 1.4)
      R = this.dcR.hp(R + WET * (f[1] + f[3] - f[2]) * 1.4)

      // A recorder's level control: idle stays audible, full throttle does not clip.
      const pk = 0.5 * (L * L + R * R)
      this.env += (pk > this.env ? 0.0009 : 0.0001) * (pk - this.env)
      const g = Math.pow((Math.sqrt(this.env) + 1e-4) / 0.9, -0.55) * 0.24
      this.gain += 0.002 * (Math.min(g, 1.6) - this.gain)
      outL[n] = limit(L * this.gain * 1.15)
      outR[n] = limit(R * this.gain * 1.15)
    }
  }
}
