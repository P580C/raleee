import { describe, expect, it } from 'vitest'
import { AIDriver } from '../src/sim/aiDriver'
import { FreeRoamSession, MemoryDistanceStore } from '../src/sim/freeRoam'
import { convexHull, makeObstacle } from '../src/sim/obstacles'
import { CarState, placeCar, SIM_DT, type Controls } from '../src/sim/vehicle'
import { weatherGrip, WEATHERS } from '../src/sim/weather'
import { tuning } from '../src/tuning'

const idle: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }

function setup(opts: { seed?: number; store?: MemoryDistanceStore; shiftAt?: number; cycleSeconds?: number } = {}) {
  const prev = new CarState()
  const curr = new CarState()
  const store = opts.store ?? new MemoryDistanceStore()
  const fr = new FreeRoamSession({ seed: opts.seed ?? 1, prev, curr, store, shiftAt: opts.shiftAt, cycleSeconds: opts.cycleSeconds })
  return { fr, curr, store }
}

function step(fr: FreeRoamSession, c: Controls, seconds: number, each?: () => void): void {
  for (let i = 0; i < seconds / SIM_DT; i++) {
    fr.step(c, SIM_DT)
    fr.frame(SIM_DT)
    each?.()
  }
}

/** Move the car `ahead` metres along the Road and take one step (a fast way to cover distance). */
function jump(fr: FreeRoamSession, curr: CarState, ahead: number): void {
  const target = curr.trackS + ahead
  let i = 0
  while (i < fr.track.n - 1 && fr.track.ps[i] < target) i++
  placeCar(curr, fr.track, i)
  fr.step(idle, SIM_DT)
}

describe('free roam: the endless Road', () => {
  it('never runs out under an expert driver, keeps a bounded window, and the distance runs on smoothly', () => {
    const { fr, curr } = setup({ seed: 3 })
    const ai = new AIDriver(1, () => 0.5)
    const c: Controls = { ...idle }
    let lastG = fr.globalS
    let worstJump = 0
    let minAhead = Infinity
    let maxWindow = 0
    for (let i = 0; i < 150 / SIM_DT; i++) {
      ai.drive(curr, fr.track, [], SIM_DT, c)
      fr.step(c, SIM_DT)
      fr.frame(SIM_DT)
      const g = fr.globalS
      worstJump = Math.max(worstJump, Math.abs(g - lastG) - curr.speed * SIM_DT)
      lastG = g
      const last = fr.chunks[fr.chunks.length - 1]
      minAhead = Math.min(minAhead, last.s0 + last.length - g)
      maxWindow = Math.max(maxWindow, fr.track.length)
    }
    expect(fr.distance).toBeGreaterThan(2500)
    expect(minAhead).toBeGreaterThan(1000)
    expect(maxWindow).toBeLessThan(2600)
    expect(worstJump).toBeLessThan(1)
  })

  it('never crosses or overlaps itself, over a long way and several seeds', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { fr, curr } = setup({ seed })
      const seen = new Map<number, { x: number; z: number; e: number }[]>()
      const take = () => {
        // In absolute coordinates (the origin shifts on a long drive).
        for (const ch of fr.chunks) if (!seen.has(ch.id)) seen.set(ch.id, ch.points.map((p) => ({ x: p.x + fr.shiftX, z: p.z + fr.shiftZ, e: p.e ?? 0 })))
      }
      take()
      for (let k = 0; k < 120; k++) {
        jump(fr, curr, 150)
        take()
      }
      // Points of chunks two or more apart never come within a Road width (+1 m) at the same height.
      const ids = [...seen.keys()].sort((a, b) => a - b)
      const cell = 30
      const grid = new Map<string, { id: number; x: number; z: number; e: number }[]>()
      for (const id of ids) for (const p of seen.get(id)!) {
        const key = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`
        ;(grid.get(key) ?? grid.set(key, []).get(key)!).push({ id, ...p })
      }
      let closest = Infinity
      for (const id of ids) {
        for (const p of seen.get(id)!) {
          const cx = Math.floor(p.x / cell)
          const cz = Math.floor(p.z / cell)
          for (let dx = -1; dx <= 1; dx++)
            for (let dz = -1; dz <= 1; dz++)
              for (const q of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
                if (Math.abs(q.id - id) < 2 || Math.abs(q.e - p.e) >= 4) continue
                closest = Math.min(closest, Math.hypot(q.x - p.x, q.z - p.z))
              }
        }
      }
      expect(seen.size).toBeGreaterThan(60)
      expect(closest).toBeGreaterThan(15)
    }
  })

  it('passes through tarmac, dirt and sand on a long drive', () => {
    const { fr, curr } = setup({ seed: 11 })
    const seen = new Map<number, string[]>()
    const take = () => {
      for (const ch of fr.chunks) if (!seen.has(ch.id)) seen.set(ch.id, ch.points.flatMap((p) => (p.surface ? [p.surface] : [])))
    }
    take()
    for (let k = 0; k < 80; k++) {
      jump(fr, curr, 150)
      take()
    }
    const changes: string[] = []
    for (const id of [...seen.keys()].sort((a, b) => a - b)) for (const x of seen.get(id)!) if (changes.at(-1) !== x) changes.push(x)
    expect(new Set(changes)).toEqual(new Set(['tarmac', 'dirt', 'sand']))
    expect(changes.length).toBeGreaterThan(10)
  })

  it('the same seed gives the same Road; another seed a different one', () => {
    const lay = (seed: number) => {
      const { fr, curr } = setup({ seed })
      for (let k = 0; k < 30; k++) jump(fr, curr, 150)
      return fr.laidPieces.slice(0, 40).join(' ')
    }
    expect(lay(9)).toBe(lay(9))
    expect(lay(9)).not.toBe(lay(10))
  })

  it('shifts back towards the origin on a long drive, carrying on smoothly', () => {
    const { fr, curr } = setup({ seed: 2, shiftAt: 600 })
    let shifts = 0
    let lastG = fr.globalS
    for (let k = 0; k < 40; k++) {
      const before = fr.shiftVersion
      jump(fr, curr, 100)
      if (fr.shiftVersion > before) shifts++
      expect(fr.globalS - lastG).toBeGreaterThan(90)
      expect(fr.globalS - lastG).toBeLessThan(110)
      lastG = fr.globalS
      expect(Math.abs(curr.x)).toBeLessThan(800)
      expect(Math.abs(curr.z)).toBeLessThan(800)
      expect(Math.abs(curr.lateral)).toBeLessThan(1)
    }
    expect(shifts).toBeGreaterThan(1)
  })
})

describe('free roam: Conditions', () => {
  it('the Weather changes every 1-2 km, blending gradually, and grip follows the blend', () => {
    const { fr, curr } = setup({ seed: 5 })
    const samples: { s: number; dom: string; w: Record<string, number>; grip: number }[] = []
    for (let k = 0; k < 1200; k++) {
      jump(fr, curr, 10)
      const c = fr.conditions
      samples.push({ s: fr.globalS, dom: c.dominant, w: { ...c.weights }, grip: c.grip })
    }
    let biggestStep = 0
    for (let i = 0; i < samples.length; i++) {
      const w = samples[i].w
      const sum = WEATHERS.reduce((a, x) => a + w[x], 0)
      expect(sum).toBeCloseTo(1, 9)
      expect(samples[i].grip).toBeCloseTo(WEATHERS.reduce((a, x) => a + w[x] * weatherGrip(x), 0), 9)
      if (i > 0) for (const x of WEATHERS) biggestStep = Math.max(biggestStep, Math.abs(w[x] - samples[i - 1].w[x]))
    }
    // ~10 m apart, blending over 300 m: no sudden switch.
    expect(biggestStep).toBeLessThan(0.1)
    // Within any 2.3 km the dominant Weather changes at least once.
    for (let i = 0; i < samples.length; i++) {
      const j = samples.findIndex((x) => x.s > samples[i].s + 2300)
      if (j < 0) break
      expect(new Set(samples.slice(i, j).map((x) => x.dom)).size).toBeGreaterThan(1)
    }
  })

  it('the Weather is chosen as far ahead as the Road exists, and is what you get when you arrive', () => {
    const { fr, curr } = setup({ seed: 12 })
    for (let round = 0; round < 6; round++) {
      // Every stretch of Road already laid has its Weather decided...
      const last = fr.chunks[fr.chunks.length - 1]
      const probes = [0.2, 0.5, 0.9].map((k) => last.s0 + last.length * k)
      const planned = probes.map((s) => fr.weatherAt(s))
      // ...and driving there finds exactly that.
      for (let i = 0; i < probes.length; i++) {
        while (fr.globalS < probes[i] - 1) jump(fr, curr, Math.min(150, probes[i] - fr.globalS))
        const now = fr.weatherAt(fr.globalS)
        const there = fr.weatherAt(probes[i])
        expect(there).toEqual(planned[i])
        for (const w of WEATHERS) expect(fr.conditions.weights[w]).toBeCloseTo(now[w], 9)
      }
    }
  })

  it('the Time of day cycles day, dusk, night, dawn', () => {
    const { fr } = setup({ seed: 4, cycleSeconds: 6 })
    const phases: string[] = []
    let maxNight = 0
    step(fr, idle, 7, () => {
      const p = fr.conditions.phase
      if (phases[phases.length - 1] !== p) phases.push(p)
      maxNight = Math.max(maxNight, fr.conditions.night)
    })
    expect(phases.join(' ')).toMatch(/day dusk night dawn day/)
    expect(maxNight).toBe(1)
  })
})

describe('free roam: distance and rules', () => {
  it('counts only forward progress: reversing adds nothing', () => {
    const { fr } = setup({ seed: 6 })
    step(fr, { ...idle, throttle: 1 }, 3)
    // Stop (still forward progress), then reverse.
    step(fr, { ...idle, brake: 1 }, 2.5)
    const d = fr.distance
    expect(d).toBeGreaterThan(20)
    step(fr, { ...idle, brake: 1 }, 5)
    expect(fr.distance).toBeCloseTo(d, 1)
  })

  it('keeps a lifetime total that is saved and read back', () => {
    const store = new MemoryDistanceStore()
    store.total = 1000
    const a = setup({ seed: 7, store })
    step(a.fr, { ...idle, throttle: 1 }, 4)
    a.fr.leave()
    expect(store.total).toBeCloseTo(1000 + a.fr.distance, 6)
    const b = setup({ seed: 8, store })
    expect(b.fr.lifetime).toBeCloseTo(store.total, 6)
  })

  it('a heavy impact does not Crash or stop anything: you just bounce', () => {
    const { fr, curr } = setup({ seed: 6 })
    // A block 35 m straight ahead of the car.
    const bx = curr.x + Math.sin(curr.heading) * 35
    const bz = curr.z + Math.cos(curr.heading) * 35
    fr.track.obstacles = [makeObstacle(convexHull([-5, -5, 5, -5, 5, 5, -5, 5]), 3, bx, curr.y, bz, 0)]
    let hit = 0
    step(fr, { ...idle, throttle: 1 }, 4, () => (hit = Math.max(hit, curr.stepHit)))
    expect(hit).toBeGreaterThan(tuning.crashImpact)
    // Still drivable: back away from it.
    step(fr, { ...idle, brake: 1 }, 2)
    expect(curr.speed).toBeGreaterThan(1)
  })

  it('far off the Road, the car is put back on it', () => {
    const { fr, curr } = setup({ seed: 6 })
    let farthest = 0
    let resetBack = false
    step(fr, { ...idle, throttle: 1, steer: 1 }, 25, () => {
      farthest = Math.max(farthest, Math.abs(curr.lateral))
      if (farthest > 40 && Math.abs(curr.lateral) < 1) resetBack = true
    })
    expect(farthest).toBeGreaterThan(40)
    expect(resetBack).toBe(true)
  })
})
