import { describe, expect, it } from 'vitest'
import { CARS } from '../src/cars'
import { Engine, SR } from '../src/audio/firingOrder/engine'
import { ENGINE_SPECS, type EngineSpec } from '../src/audio/firingOrder/engines'
import { Studio } from '../src/audio/firingOrder/studio'

/** Run for `seconds`; returns the loudness (RMS) and peak of the left channel, and the mean RPM. */
function run(e: Engine, studio: Studio, seconds: number): { rms: number; peak: number; rpm: number } {
  const l = new Float32Array(128)
  const r = new Float32Array(128)
  let sum = 0
  let peak = 0
  let rpm = 0
  const blocks = Math.round((seconds * SR) / 2 / 128)
  for (let i = 0; i < blocks; i++) {
    studio.render(e, l, r)
    rpm += e.rpm / blocks
    for (const x of l) {
      sum += x * x
      peak = Math.max(peak, Math.abs(x))
    }
  }
  return { rms: Math.sqrt(sum / (blocks * 128)), peak, rpm }
}

const all = Object.entries(ENGINE_SPECS) as [string, EngineSpec][]

describe('engine simulation (Firing Order port)', () => {
  // These also pin the port to the original: its own calibration gives the same numbers for its engines.
  it.each(all)('%s has up to date loudness levels', (_, spec) => {
    const got = Engine.calibrate(spec)
    got.forEach((x, i) => expect(x / spec.levels[i], `levels should be ${got.map((v) => v.toPrecision(6))}`).toBeCloseTo(1, 4))
  })

  it.each([...new Set(CARS.map((c) => c.engineSim))])('%s idles, revs to the redline and lifts off cleanly', (id) => {
    const spec: EngineSpec = ENGINE_SPECS[id]
    const e = new Engine(spec)
    const studio = new Studio()
    e.follow(spec.idle)
    run(e, studio, 1)
    const idle = run(e, studio, 0.5)
    expect(idle.rpm / spec.idle).toBeCloseTo(1, 1)
    expect(idle.rms).toBeGreaterThan(0.02)

    e.gas = 1
    e.follow(spec.redline)
    run(e, studio, 0.5)
    const flat = run(e, studio, 0.5)
    expect(flat.rpm / spec.redline).toBeCloseTo(1, 1)
    expect(flat.rms).toBeGreaterThan(idle.rms)
    expect(flat.peak).toBeLessThan(1)

    e.gas = 0
    e.follow(spec.idle)
    const lift = run(e, studio, 1)
    expect(lift.rms).toBeGreaterThan(0.01)
    expect(lift.peak).toBeLessThan(1)
  })
})
