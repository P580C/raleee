import { describe, expect, it } from 'vitest'
import { AIDriver } from '../src/sim/aiDriver'
import {
  ChampionshipSession,
  MemoryProgressStore,
  PLAYER_ID,
  POINTS,
  RESET_PENALTY,
  START_GAP,
  type ChampionshipDef,
  type CompetitorDef,
  type Progress,
  type RoundRun,
} from '../src/sim/championship'
import { piecesToTrackData, type PieceTrackData } from '../src/sim/pieces'
import { Track } from '../src/sim/track'
import { CarState, collideCars, placeCar, SIM_DT, type Controls } from '../src/sim/vehicle'
import { tuning } from '../src/tuning'

/** A short Stage with a bend: about 300 m start to finish. */
const STAGE: PieceTrackData = {
  format: 'pieces',
  name: 'test',
  heading: 0,
  pieces: [
    { k: 'straight', surface: 'tarmac' },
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
/** A long straight (for catching). */
const STRAIGHT: PieceTrackData = {
  format: 'pieces',
  name: 'straight',
  heading: 0,
  pieces: Array.from({ length: 30 }, () => ({ k: 'straight' as const })),
  autoScenery: false,
}
const stage = (data: PieceTrackData = STAGE) => new Track(piecesToTrackData(data))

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

function champs(f: CompetitorDef[] = field(9), rounds = 2): ChampionshipDef[] {
  return [
    {
      id: 'open',
      name: 'Open',
      carClass: 'test',
      rounds: Array.from({ length: rounds }, () => ({ stage: 'test', weather: 'clear' as const, timeOfDay: 'day' as const })),
      prizes: [1000, 700, 500, 400, 300, 250, 200, 150, 100, 50],
      field: f,
      unlockedBy: null,
    },
    { id: 'next', name: 'Next', carClass: 'fast', rounds: [], prizes: [], field: [], unlockedBy: 'open' },
  ]
}

const CARS = [
  { id: 'coupe', carClass: 'test', price: 0 },
  { id: 'rocket', carClass: 'fast', price: 100 },
]

function session(f?: CompetitorDef[], opts: { rounds?: number; store?: MemoryProgressStore; seed?: number } = {}) {
  const store = opts.store ?? new MemoryProgressStore()
  return {
    store,
    s: new ChampionshipSession({ championships: champs(f, opts.rounds), cars: CARS, store, rand: seeded(opts.seed ?? 7), startingCar: 'coupe' }),
  }
}

const idle: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }

/** Drive the player through a whole Round with `drive` deciding the controls, then let it finish. */
function playRound(run: RoundRun, drive: (run: RoundRun, c: Controls) => void, each?: () => void): void {
  const c: Controls = { ...idle }
  for (let i = 0; i < 400 / SIM_DT && run.phase !== 'done'; i++) {
    drive(run, c)
    run.step(c, SIM_DT)
    run.frame(SIM_DT)
    each?.()
    if (run.phase === 'after') break
  }
}

/** The player drives with an expert AI's controls. */
function expert(seed = 3) {
  const ai = new AIDriver(1, seeded(seed))
  return (run: RoundRun, c: Controls) => {
    const tr = run.entrants.map((e) => ({ s: e.state, active: false, stopped: false }))
    ai.drive(run.player.state, run.course.track, tr, SIM_DT, c)
  }
}

function start(s: ChampionshipSession, data?: PieceTrackData) {
  const prev = new CarState()
  const curr = new CarState()
  return s.startRound(stage(data), prev, curr)
}

describe('championship: entering', () => {
  it('starts you with your car, no money and only the open Championship', () => {
    const { s } = session()
    expect(s.progress).toMatchObject({ money: 0, owned: ['coupe'], season: null })
    expect(s.isUnlocked('open')).toBe(true)
    expect(s.isUnlocked('next')).toBe(false)
  })

  it('refuses a locked Championship, a car you do not own, and the wrong Class', () => {
    const { s } = session()
    expect(s.entryProblem('next', 'coupe')).toMatch(/Locked/)
    expect(s.entryProblem('open', 'rocket')).toMatch(/own/)
    s.progress.owned.push('rocket')
    expect(s.entryProblem('open', 'rocket')).toMatch(/test/)
    expect(s.entryProblem('open', 'coupe')).toBeNull()
    s.enter('open', 'coupe')
    expect(s.current!.id).toBe('open')
    expect(s.entryProblem('open', 'coupe')).toMatch(/in progress/)
  })
})

describe('championship: a Round', () => {
  it('starts cars 8 s apart with you 5th, the cars ahead already out on the Stage at your countdown', () => {
    const { s } = session()
    s.enter('open', 'coupe')
    const run = start(s)
    expect(run.entrants.map((e) => e.id).indexOf(PLAYER_ID)).toBe(4)
    expect(run.entrants.map((e) => e.slot)).toEqual(run.entrants.map((_, i) => i * START_GAP))
    expect(run.phase).toBe('countdown')
    const ahead = run.entrants.slice(0, 4)
    expect(ahead.every((e) => e.run.state !== 'waiting' && e.run.distance > 0)).toBe(true)
    expect(ahead[0].run.distance).toBeGreaterThan(ahead[3].run.distance)
    expect(run.entrants.slice(5).every((e) => e.run.state === 'waiting')).toBe(true)
    // The countdown holds you, then GO.
    const z0 = run.player.state.z
    const beats = new Set<number>()
    for (let i = 0; i < (3 * tuning.countdownBeat) / SIM_DT - 2; i++) {
      run.step({ ...idle, throttle: 1 }, SIM_DT)
      beats.add(run.beat)
    }
    expect([...beats]).toEqual([3, 2, 1])
    expect(Math.abs(run.player.state.z - z0)).toBeLessThan(0.01)
    for (let i = 0; i < 4; i++) run.step({ ...idle, throttle: 1 }, SIM_DT)
    expect(run.phase).toBe('driving')
  })

  it('Competitors drive the Stage to the finish, the better one faster', () => {
    const { s } = session([
      { id: 'fast', name: 'Fast', skill: 1, livery: '#fff' },
      { id: 'slow', name: 'Slow', skill: 0, livery: '#000' },
    ])
    s.enter('open', 'coupe')
    const run = start(s)
    run.retire()
    run.skip()
    const fast = run.entrants.find((e) => e.id === 'fast')!.run
    const slow = run.entrants.find((e) => e.id === 'slow')!.run
    expect(fast.state).toBe('finished')
    expect(slow.state).toBe('finished')
    expect(fast.total).toBeLessThan(slow.total)
  })

  it('is reproducible with the same seed, and SKIP gives the same result as letting it run', () => {
    const times = (skip: boolean) => {
      const { s } = session(undefined, { seed: 11 })
      s.enter('open', 'coupe')
      const run = start(s)
      run.retire()
      if (skip) run.skip()
      else while (run.phase !== 'done') run.step(idle, SIM_DT)
      return run.entrants.map((e) => `${e.id}:${e.run.state}:${e.run.total.toFixed(3)}`)
    }
    const a = times(true)
    expect(times(true)).toEqual(a)
    expect(times(false)).toEqual(a)
  })

  it('a slower car is caught and passed without a Crash', () => {
    // You start 5th of 6 and crawl; the car behind starts 8 s later and has to get past.
    const { s } = session(field(5, 0.8))
    s.enter('open', 'coupe')
    const run = start(s, STRAIGHT)
    const behind = run.entrants[5]
    let passed = false
    playRound(
      run,
      (r, c) => {
        // Hold about 12 m/s (43 km/h).
        c.throttle = r.player.state.speed < 12 ? 1 : 0
        c.steer = 0
      },
      () => {
        if (behind.state.trackS > run.player.state.trackS + 10) passed = true
      },
    )
    expect(passed).toBe(true)
    expect(run.player.run.state).not.toBe('crashed')
    expect(behind.run.state).not.toBe('crashed')
  })

  it('cars never drive through each other', () => {
    const { s } = session(field(9, 0.5), { seed: 5 })
    s.enter('open', 'coupe')
    const run = start(s)
    run.retire()
    let worst = Infinity
    for (let i = 0; i < 300 / SIM_DT && run.phase !== 'done'; i++) {
      run.step(idle, SIM_DT)
      const on = run.entrants.filter((e) => e.run.state === 'running' || (e.run.state === 'crashed' && !e.isPlayer))
      for (let a = 0; a < on.length; a++)
        for (let b = a + 1; b < on.length; b++) worst = Math.min(worst, Math.hypot(on[a].state.x - on[b].state.x, on[a].state.z - on[b].state.z))
    }
    // Centres stay at least most of a car's width apart (circles of carRadius never sink far in).
    expect(worst).toBeGreaterThan(tuning.carRadius * 1.5)
  })

  it('an auto-reset adds 5 s', () => {
    const { s } = session(field(1))
    s.enter('open', 'coupe')
    const run = start(s)
    // Drive hard off the side of the Stage until reset.
    for (let i = 0; i < 20 / SIM_DT && run.player.run.resets === 0; i++) {
      run.step({ throttle: 1, steer: 1, handbrake: false, brake: 0 }, SIM_DT)
      run.frame(SIM_DT)
    }
    expect(run.player.run.resets).toBe(1)
    expect(run.player.run.penalty).toBe(RESET_PENALTY)
    expect(run.player.run.total).toBeCloseTo(run.player.run.time + RESET_PENALTY, 6)
  })

  it('leaving mid-Round is a Crash at the distance reached', () => {
    const { s } = session(field(2))
    s.enter('open', 'coupe')
    const run = start(s)
    for (let i = 0; i < 6 / SIM_DT; i++) run.step({ ...idle, throttle: 1 }, SIM_DT)
    const d = run.player.run.distance
    expect(d).toBeGreaterThan(20)
    run.retire()
    expect(run.player.run.state).toBe('crashed')
    expect(run.player.run.distance).toBe(d)
    run.skip()
    expect(run.phase).toBe('done')
  })
})

describe('championship: car-to-car hits', () => {
  const head = (s: CarState, z: number, heading: number, v: number) => {
    s.x = 0
    s.z = z
    s.heading = heading
    s.vx = 0
    s.vz = v
    s.y = 0
  }

  it('a hard head-on hit is above the Crash threshold for both cars; a nudge is not', () => {
    const a = new CarState()
    const b = new CarState()
    head(a, 0, 0, 12)
    head(b, 7.5, Math.PI, -12)
    collideCars(a, b)
    expect(a.hitImpact).toBeGreaterThan(tuning.crashImpact)
    expect(b.hitImpact).toBe(a.hitImpact)
    const c = new CarState()
    const d = new CarState()
    head(c, 0, 0, 3)
    head(d, 7.5, 0, 1)
    collideCars(c, d)
    expect(c.hitImpact).toBeGreaterThan(0)
    expect(c.hitImpact).toBeLessThan(tuning.crashImpact)
  })

  it('a Crashed car is a fixed obstacle', () => {
    const t = stage()
    const a = new CarState()
    const b = new CarState()
    placeCar(a, t, 0)
    placeCar(b, t, 0)
    head(a, 0, 0, 10)
    head(b, 7.5, 0, 0)
    collideCars(a, b, false, true)
    expect(b.vz).toBe(0)
    expect(b.z).toBe(7.5)
    expect(a.vz).toBeLessThan(0)
  })
})

describe('championship: the season', () => {
  it('scores places with points and prize money, finishers by Time then Crashes by distance', () => {
    const { s } = session()
    s.enter('open', 'coupe')
    start(s).retire()
    const out = s.closeRound()
    expect(out.order.length).toBe(10)
    expect(out.order[9]).toBe(PLAYER_ID)
    expect(out.playerPlace).toBe(10)
    out.order.forEach((id, i) => expect(out.points[id]).toBe(POINTS[i]))
    expect(s.progress.money).toBe(50)
    expect(s.progress.season!.money[out.order[0]]).toBe(1000)
    // Standings follow the points; the next start order is the standings reversed, leader last.
    expect(out.standings[0].id).toBe(out.order[0])
    expect(s.progress.season!.order).toEqual(out.standings.map((st) => st.id).reverse())
    expect(s.progress.season!.round).toBe(1)
  })

  it('a podium at the end unlocks the next Championship', () => {
    const { s } = session(field(3, 0), { rounds: 1 })
    s.enter('open', 'coupe')
    const run = start(s)
    playRound(run, expert())
    expect(run.player.run.state).toBe('finished')
    const out = s.closeRound()
    expect(out.finished).toBe(true)
    expect(out.finalPlace).toBeLessThanOrEqual(3)
    expect(out.unlocked).toEqual(['next'])
    expect(s.isUnlocked('next')).toBe(true)
    expect(s.progress.season).toBeNull()
  })

  it('no podium, no unlock', () => {
    const { s } = session(field(3, 1), { rounds: 1 })
    s.enter('open', 'coupe')
    start(s).retire()
    const out = s.closeRound()
    expect(out.finalPlace).toBe(4)
    expect(out.unlocked).toEqual([])
    expect(s.isUnlocked('next')).toBe(false)
  })

  it('saves after every Round and resumes there; abandoning clears it', () => {
    const store = new MemoryProgressStore()
    const { s } = session(undefined, { store })
    s.enter('open', 'coupe')
    start(s).retire()
    const out = s.closeRound()
    const again = session(undefined, { store }).s
    expect(again.current!.id).toBe('open')
    expect(again.progress.season!.round).toBe(1)
    expect(again.standings().map((st) => st.points)).toEqual(out.standings.map((st) => st.points))
    expect(again.nextRound).toEqual(champs()[0].rounds[1])
    again.abandon()
    expect(session(undefined, { store }).s.progress.season).toBeNull()
  })
})

describe('championship: the shop', () => {
  it('buys a car you can afford, refuses one you cannot or already own', () => {
    const store = new MemoryProgressStore()
    const p: Progress = { money: 80, owned: ['coupe'], unlocked: ['open'], season: null }
    store.save(p)
    const { s } = session(undefined, { store })
    expect(s.buy('rocket')).toBe(false)
    s.progress.money = 150
    expect(s.buy('rocket')).toBe(true)
    expect(s.progress.money).toBe(50)
    expect(s.owns('rocket')).toBe(true)
    expect(s.buy('rocket')).toBe(false)
    expect(store.load()!.owned).toContain('rocket')
  })
})

describe('championship: the start line', () => {
  it('the next car waits while you sit on the line, and its Time starts when it goes', () => {
    const { s } = session(field(5))
    s.enter('open', 'coupe')
    const run = start(s)
    const next = run.entrants[5]
    for (let i = 0; i < 14 / SIM_DT; i++) run.step(idle, SIM_DT)
    expect(next.run.state).toBe('waiting')
    for (let i = 0; i < 6 / SIM_DT; i++) run.step({ ...idle, throttle: 1 }, SIM_DT)
    expect(next.run.state).toBe('running')
    expect(next.run.time).toBeLessThan(5)
  })
})

describe('championship: a stopped car', () => {
  it('a car stopped in the middle of the Road is driven round, not queued behind for ever', () => {
    const { s } = session(field(5, 0.8))
    s.enter('open', 'coupe')
    const run = start(s, STRAIGHT)
    const behind = run.entrants[5]
    // Pull away 40 m, then stop dead in the middle of the Road.
    for (let i = 0; i < 40 / SIM_DT && run.player.run.distance < 40; i++) run.step({ ...idle, throttle: run.phase === 'driving' ? 1 : 0 }, SIM_DT)
    for (let i = 0; i < 20 / SIM_DT && behind.state.trackS < run.player.state.trackS + 20; i++) run.step({ ...idle, brake: run.player.state.forwardSpeed > 0.3 ? 1 : 0 }, SIM_DT)
    expect(behind.state.trackS).toBeGreaterThan(run.player.state.trackS + 20)
  })
})
