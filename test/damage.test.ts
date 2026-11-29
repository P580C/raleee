import { describe, expect, it } from 'vitest'
import { AIDriver } from '../src/sim/aiDriver'
import { ChampionshipSession, MemoryProgressStore, PLAYER_ID, type ChampionshipDef, type CompetitorDef, type RoundRun } from '../src/sim/championship'
import { noDamage, type Damage } from '../src/sim/damage'
import { convexHull, makeObstacle } from '../src/sim/obstacles'
import { piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { Track } from '../src/sim/track'
import { CarState, SIM_DT, type Controls } from '../src/sim/vehicle'
import { tuning } from '../src/tuning'

const STRAIGHT: PieceTrackData = {
  format: 'pieces',
  name: 'straight',
  heading: 0,
  pieces: Array.from({ length: 30 }, () => ({ k: 'straight' as const })),
  autoScenery: false,
}
/** About 300 m with a bend. */
const BENDY: PieceTrackData = {
  format: 'pieces',
  name: 'bendy',
  heading: 0,
  pieces: [
    { k: 'straight' },
    { k: 'straight' },
    { k: 'straight' },
    { k: 'bend90', t: 'L' },
    { k: 'straight' },
    { k: 'straight' },
    { k: 'bend45', t: 'R' },
    { k: 'straight' },
    { k: 'straight' },
  ],
  autoScenery: false,
}

function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const field = (n: number, skill = 0.6): CompetitorDef[] =>
  Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `Driver ${i}`, skill, livery: '#888888' }))

function champs(f: CompetitorDef[], rounds = 3): ChampionshipDef[] {
  return [
    {
      id: 'open',
      name: 'Open',
      carClass: 'test',
      rounds: Array.from({ length: rounds }, () => ({ stage: 'x', weather: 'clear' as const, timeOfDay: 'day' as const })),
      prizes: [1000, 700, 500, 400, 300, 250, 200, 150, 100, 50],
      field: f,
      unlockedBy: null,
      repairRate: 2000,
    },
  ]
}

/** A session in its first Round with `carried` Damage on the player (and optional Competitors' Damage). */
function setup(opts: { field?: CompetitorDef[]; damage?: Record<string, Damage>; seed?: number; money?: number; rounds?: number } = {}) {
  const store = new MemoryProgressStore()
  const f = opts.field ?? field(1)
  let s = new ChampionshipSession({ championships: champs(f, opts.rounds), cars: [{ id: 'car', carClass: 'test', price: 0 }], store, rand: seeded(opts.seed ?? 7), startingCar: 'car' })
  s.enter('open', 'car')
  if (opts.damage || opts.money) {
    // Through the saved state: as if carried from an earlier Round.
    const p = store.load()!
    p.money = opts.money ?? p.money
    Object.assign(p.season!.damage!, opts.damage ?? {})
    store.save(p)
    s = new ChampionshipSession({ championships: champs(f, opts.rounds), cars: [{ id: 'car', carClass: 'test', price: 0 }], store, rand: seeded(opts.seed ?? 7), startingCar: 'car' })
  }
  return { s, store }
}

function begin(s: ChampionshipSession, data: PieceTrackData = STRAIGHT, prepare?: (t: Track) => void): RoundRun {
  const t = new Track(piecesToTrackData(data))
  prepare?.(t)
  return s.startRound(t, new CarState(), new CarState())
}

const idle: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }

/** Step to GO (holding nothing). */
function toGo(run: RoundRun): void {
  for (let i = 0; i < 10 / SIM_DT && run.phase === 'countdown'; i++) run.step(idle, SIM_DT)
}

function drive(run: RoundRun, c: Controls, seconds: number, each?: () => void): void {
  for (let i = 0; i < seconds / SIM_DT && run.phase !== 'done'; i++) {
    run.step(c, SIM_DT)
    run.frame(SIM_DT)
    each?.()
  }
}

/** Hold about `v` m/s with full throttle / lift. */
const hold = (run: RoundRun, v: number): Controls => ({ ...idle, throttle: run.player.state.speed < v ? 1 : 0 })
function driveAt(run: RoundRun, v: number, seconds: number): void {
  for (let i = 0; i < seconds / SIM_DT && run.phase !== 'done'; i++) {
    run.step(hold(run, v), SIM_DT)
    run.frame(SIM_DT)
  }
}
/** A 10 x 10 m block centred `ahead` m past the start line and `right` m right of the centreline. */
const blockAt = (t: Track, ahead: number, right = 0) => {
  const i = t.startIdx + ahead
  return makeObstacle(block, 3, t.px[i] - t.tz[i] * right, 0, t.pz[i] + t.tx[i] * right, 0)
}

const me = (run: RoundRun) => run.player
const dmg = (run: RoundRun) => run.player.condition.damage
const block = convexHull([-5, -5, 5, -5, 5, 5, -5, 5])

describe('damage: from hits', () => {
  it('a gentle nudge does no Damage', () => {
    const { s } = setup()
    let hit = 0
    const run = begin(s, STRAIGHT, (t) => (t.obstacles = [blockAt(t, 20)]))
    toGo(run)
    for (let i = 0; i < 12 / SIM_DT; i++) {
      run.step(hold(run, 2.2), SIM_DT)
      hit = Math.max(hit, run.player.state.stepHit)
    }
    expect(hit).toBeGreaterThan(0.5) // reached the block
    expect(dmg(run)).toMatchObject({ front: 0, susp: 0, body: 0 })
  })

  it('a head-on hit damages the Front and Body, not the Suspension, more the harder it is', () => {
    const hitAt = (speed: number) => {
      const { s } = setup()
      const run = begin(s, STRAIGHT, (t) => (t.obstacles = [blockAt(t, 70)]))
      toGo(run)
      driveAt(run, speed, 10)
      expect(me(run).run.state).toBe('running') // not a Crash
      return { ...dmg(run) }
    }
    const soft = hitAt(8)
    const hard = hitAt(13)
    expect(soft.front).toBeGreaterThan(0)
    expect(soft.body).toBeGreaterThan(0)
    expect(soft.susp).toBe(0)
    expect(hard.front).toBeGreaterThan(soft.front)
  })

  it('a side hit damages the Suspension and Body', () => {
    const { s } = setup()
    // A wall alongside the Road on the car's right (sim right = -x when heading +z).
    // A wall right alongside the start, its edge 2.5 m right of the centreline.
    const run = begin(s, STRAIGHT, (t) => (t.obstacles = [blockAt(t, 3, 7.5)]))
    toGo(run)
    // Slide sideways into it (right of travel is -x when heading +z).
    me(run).state.vx = -9
    drive(run, idle, 1.5)
    expect(dmg(run).susp).toBeGreaterThan(0)
    expect(dmg(run).body).toBeGreaterThan(0)
    expect(dmg(run).front).toBe(0)
  })

  it('a hard landing damages the Suspension', () => {
    const { s } = setup()
    const run = begin(s)
    toGo(run)
    me(run).state.y += 7
    me(run).state.vy = -6
    me(run).state.grounded = false
    me(run).state.airTime = 0.5
    drive(run, idle, 2)
    expect(dmg(run).susp).toBeGreaterThan(0)
    expect(dmg(run).front).toBe(0)
  })
})

describe('damage: effects on driving', () => {
  const distanceIn = (damage: Damage | null, seconds = 8) => {
    const { s } = setup({ damage: damage ? { [PLAYER_ID]: damage } : undefined })
    const run = begin(s)
    toGo(run)
    drive(run, { ...idle, throttle: 1 }, seconds)
    return me(run).run.distance
  }

  it('Front damage costs acceleration and top speed', () => {
    expect(distanceIn({ ...noDamage(), front: 1 })).toBeLessThan(distanceIn(null) * 0.93)
  })

  it('Suspension damage pulls the car to one side', () => {
    const { s } = setup({ damage: { [PLAYER_ID]: { ...noDamage(), susp: 1, side: 1 } } })
    const run = begin(s)
    toGo(run)
    drive(run, { ...idle, throttle: 0.6 }, 4)
    // Pulls right (+ lateral is right of travel).
    expect(me(run).state.lateral).toBeGreaterThan(2)
    const plain = setup()
    const r2 = begin(plain.s)
    toGo(r2)
    drive(r2, { ...idle, throttle: 0.6 }, 4)
    expect(Math.abs(me(r2).state.lateral)).toBeLessThan(0.2)
  })

  it('Damage carried into a Round is there from the start', () => {
    const { s } = setup({ damage: { [PLAYER_ID]: { ...noDamage(), body: 0.5 } } })
    const run = begin(s)
    expect(dmg(run).body).toBe(0.5)
  })
})

describe('failures', () => {
  /** Full throttle on the straight for `seconds` after `kind` is injected at `after` seconds. */
  const withFailure = (kind: Parameters<RoundRun['injectFailure']>[1] | null, opts: { after?: number; seconds?: number; brakeFirst?: boolean } = {}) => {
    const { s } = setup()
    const run = begin(s)
    toGo(run)
    drive(run, { ...idle, throttle: 1 }, opts.after ?? 0)
    if (kind) run.injectFailure(PLAYER_ID, kind)
    if (opts.brakeFirst) drive(run, { ...idle, brake: 1 }, 6)
    const d0 = me(run).run.distance
    let top = 0
    drive(run, { ...idle, throttle: 1 }, opts.seconds ?? 8, () => (top = Math.max(top, me(run).state.speed)))
    return { run, dist: me(run).run.distance - d0, top }
  }

  it('a puncture slows you but you still finish', () => {
    const base = withFailure(null, { seconds: 4 })
    const flat = withFailure('puncture', { seconds: 4 })
    expect(flat.dist).toBeLessThan(base.dist * 0.97)
    // Steering against the pull, it gets home.
    const ai = new AIDriver(1, seeded(2))
    const c: Controls = { ...idle }
    for (let i = 0; i < 120 / SIM_DT && flat.run.phase === 'driving'; i++) {
      ai.drive(me(flat.run).state, flat.run.course.track, [], SIM_DT, c)
      flat.run.step(c, SIM_DT)
      flat.run.frame(SIM_DT)
    }
    expect(me(flat.run).run.state).toBe('finished')
    expect(flat.run.sheet().find((r) => r.isPlayer)!.failures).toEqual(['puncture'])
  })

  it('overheating cuts power', () => {
    expect(withFailure('overheating').dist).toBeLessThan(withFailure(null).dist * 0.95)
  })

  it('a gear stuck low caps the top speed; stuck high, acceleration suffers', () => {
    const base = withFailure(null)
    const low = withFailure('stuckGear') // stuck in 1st at the start line
    expect(low.top).toBeLessThan(tuning.topSpeed * 0.3)
    expect(low.top).toBeLessThan(base.top * 0.5)
    // Stuck in top at speed, then braked to a stop: pulling away again is slow.
    const plain = withFailure(null, { after: 8, brakeFirst: true, seconds: 3 })
    const high = withFailure('stuckGear', { after: 8, brakeFirst: true, seconds: 3 })
    expect(me(high.run).condition.stuckGear).toBe(5)
    expect(high.dist).toBeLessThan(plain.dist * 0.8)
  })

  it('suspension failure takes grip: the car stops over a longer distance', () => {
    const stopFrom = (kind: 'suspension' | null) => {
      const { run } = withFailure(kind, { after: 0, seconds: 5 })
      const d0 = me(run).run.distance
      drive(run, { ...idle, brake: 1 }, 8)
      return me(run).run.distance - d0
    }
    expect(stopFrom('suspension')).toBeGreaterThan(stopFrom(null) * 1.05)
  })

  it('light failure is reported; no Failure ends a run, and each happens only once', () => {
    const { s } = setup()
    const run = begin(s, BENDY)
    toGo(run)
    for (const k of ['puncture', 'overheating', 'stuckGear', 'suspension', 'lights'] as const) run.injectFailure(PLAYER_ID, k)
    run.injectFailure(PLAYER_ID, 'lights')
    expect(me(run).condition.failures).toEqual(['puncture', 'overheating', 'stuckGear', 'suspension', 'lights'])
    const ai = new AIDriver(1, seeded(1))
    const c: Controls = { ...idle }
    for (let i = 0; i < 200 / SIM_DT && run.phase === 'driving'; i++) {
      ai.drive(me(run).state, run.course.track, [], SIM_DT, c)
      run.step(c, SIM_DT)
      run.frame(SIM_DT)
    }
    expect(me(run).run.state).toBe('finished')
  })

  it('happen more often to a damaged car', () => {
    let damaged = 0
    let healthy = 0
    for (let seed = 1; seed <= 15; seed++) {
      const { s } = setup({
        field: field(2),
        seed,
        damage: { c0: { front: 1, susp: 1, body: 1, side: 1 }, c1: noDamage() },
      })
      const run = begin(s, BENDY)
      run.retire()
      run.skip()
      damaged += run.entrants.find((e) => e.id === 'c0')!.condition.failures.length
      healthy += run.entrants.find((e) => e.id === 'c1')!.condition.failures.length
    }
    expect(damaged).toBeGreaterThan(healthy + 2)
  })
})

describe('repairs and the season', () => {
  it('Damage carries into the next Round; repairs are quoted by Damage, cost money and are saved', () => {
    const { s, store } = setup({ money: 5000, damage: { [PLAYER_ID]: { front: 0.5, susp: 0.25, body: 1, side: -1 } } })
    begin(s).retire()
    s.closeRound()
    expect(s.damageOf()).toMatchObject({ front: 0.5, susp: 0.25, body: 1 })
    expect(s.repairQuote('front')).toBe(1000)
    expect(s.repairQuote('susp')).toBe(500)
    expect(s.repairQuote('body')).toBe(800)
    const money = s.progress.money
    expect(s.repair('front')).toBe(true)
    expect(s.progress.money).toBe(money - 1000)
    expect(s.damageOf().front).toBe(0)
    expect(s.repair('front')).toBe(false) // nothing to repair
    s.progress.money = 100
    expect(s.repair('body')).toBe(false) // can't afford
    expect(store.load()!.season!.damage![PLAYER_ID]).toMatchObject({ front: 0, susp: 0.25, body: 1 })
    // And the next Round starts with it.
    expect(begin(s).player.condition.damage).toMatchObject({ front: 0, susp: 0.25, body: 1 })
  })

  it('Competitors repair their worst zone first while their money lasts, and carry the rest', () => {
    // c0 wins 1000 this Round.
    const { s } = setup({ field: field(1, 1), damage: { c0: { front: 0.3, susp: 0.4, body: 0.2, side: 1 } } })
    begin(s).retire()
    s.closeRound()
    // Prize 1000: worst zone is Suspension (0.4 x 2000 = 800, paid), next Front (0.3 x 2000 = 600, can't).
    const d = s.damageOf('c0')
    expect(d.susp).toBe(0)
    expect(d.front).toBeGreaterThanOrEqual(0.3)
    expect(s.progress.season!.money.c0).toBe(200)
  })
})
