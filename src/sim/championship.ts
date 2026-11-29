/**
 * Championship mode, pure and step-driven (no rendering): the season (Rounds, points, standings, prize
 * money, Classes, unlocks, saved progress) and the Round run that puts the player and nine Competitors on
 * one Stage. Competitors are real cars driven by AIDriver on the ordinary car simulation (docs/adr/0001).
 *
 * A Round runs like a real rally: every car starts solo, START_GAP seconds apart in reverse Championship
 * order (leader last, so the best cars don't get an empty Road), so cars catch and get caught. Cars are solid; a hit above the Crash threshold (by speed
 * difference) Crashes both, and a Crashed car stays where it stopped. Auto-resets cost RESET_PENALTY.
 * The run fast-forwards headless to the player's start slot, so the cars ahead are already out there.
 */
import { tuning as T } from '../tuning'
import { AIDriver, type Traffic } from './aiDriver'
import { CarRun, ResetFade, StageCourse, type CarRunState } from './carRun'
import { CarCondition, DAMAGE_ZONES, noDamage, type Damage, type DamageZone, type FailureKind } from './damage'
import type { Track } from './track'
import { CarState, collideCars, placeCar, SIM_DT, stepCar, type Controls } from './vehicle'
import { weatherGrip, type TimeOfDay, type Weather } from './weather'

/** Points by place, 1st to 10th. */
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
/** Seconds between cars starting. */
export const START_GAP = 8
/** Seconds added for each auto-reset in Championship. */
export const RESET_PENALTY = 5
export const PLAYER_ID = 'player'
/** The player's place in the Round 1 start order (0-based: 5th). */
const ROUND1_SLOT = 4
/** The next car waits until the start line is clear for this far (m). */
const START_CLEAR = 15
/** A car still on the Stage this long after its start (s) is out of the Round (a Crash where it is). */
const STAGE_TIME_LIMIT_PER_KM = 120

export interface CompetitorDef {
  id: string
  name: string
  /** 0 (slow, error-prone) .. 1 (fast, steady). */
  skill: number
  /** Body colour of their car. */
  livery: string
}

export interface RoundDef {
  /** Stage id. */
  stage: string
  weather: Weather
  timeOfDay: TimeOfDay
}

export interface ChampionshipDef {
  id: string
  name: string
  /** The Class of car it's for. */
  carClass: string
  rounds: RoundDef[]
  /** Prize money by place, 1st first. */
  prizes: number[]
  field: CompetitorDef[]
  /** The Championship a podium in which unlocks this one; null = open from the start. */
  unlockedBy: string | null
  /** Price to repair a whole zone of Damage (Body costs a share of it). */
  repairRate?: number
}

/** Repair price per whole zone, as a share of the Championship's repair rate. */
const ZONE_PRICE: Record<DamageZone, number> = { front: 1, susp: 1, body: 0.4 }
const DEFAULT_REPAIR_RATE = 3000

/** A car as the shop sees it. */
export interface CarOffer {
  id: string
  carClass: string
  price: number
}

export interface SeasonState {
  championshipId: string
  carId: string
  /** Index of the next Round. */
  round: number
  points: Record<string, number>
  /** Place in each Round so far, per driver. */
  places: Record<string, number[]>
  /** Competitors' money (the player's is Progress.money). */
  money: Record<string, number>
  /** Start order for the next Round (driver ids, first starter first). */
  order: string[]
  /** Damage carried into the next Round, per driver (older saves may lack it). */
  damage?: Record<string, Damage>
}

export interface Progress {
  money: number
  owned: string[]
  unlocked: string[]
  /** The Championship in progress, if any (one at a time). */
  season: SeasonState | null
}

export interface ProgressStore {
  load(): Progress | null
  save(p: Progress): void
}

export class MemoryProgressStore implements ProgressStore {
  saved: Progress | null = null
  load(): Progress | null {
    return this.saved ? structuredClone(this.saved) : null
  }
  save(p: Progress): void {
    this.saved = structuredClone(p)
  }
}

/** A driver in a Round. */
export interface Entrant {
  id: string
  name: string
  isPlayer: boolean
  livery: string | null
  /** Start time on the Round clock (s). */
  slot: number
  readonly state: CarState
  readonly prev: CarState
  readonly run: CarRun
  readonly ai: AIDriver | null
  /** Off the Road after finishing (Competitors leave at the finish so they don't block the run-out). */
  gone: boolean
  /** Throttle this step (the stuck check needs it). */
  lastThrottle: number
  /** Damage and Failures this Round. */
  readonly condition: CarCondition
}

export type SheetStatus = CarRunState

export interface SheetRow {
  id: string
  name: string
  isPlayer: boolean
  status: SheetStatus
  /** Time so far or final (s), penalties included. */
  time: number
  distance: number
  /** Place among cars that have finished or Crashed (0 while still waiting or on the Stage). */
  place: number
  /** Behind the leader (s), for finishers. */
  gap: number | null
  /** Failures suffered this Round. */
  failures: FailureKind[]
}

export type RoundPhase = 'countdown' | 'driving' | 'after' | 'done'

export interface RoundSetup {
  track: Track
  /** Start order: driver ids, first starter first. Must include PLAYER_ID. */
  order: string[]
  field: CompetitorDef[]
  /** The player's car state (and previous one, for interpolation), owned by the game. */
  playerPrev: CarState
  playerCurr: CarState
  rand: () => number
  /** Damage each driver carries into the Round. */
  damage?: Record<string, Damage>
  /** Called after the player's car is put somewhere new (start, auto-reset). */
  onPlayerTeleport?: () => void
}

/** One Round: every car on one Stage, stepped together. */
export class RoundRun {
  readonly course: StageCourse
  readonly entrants: Entrant[] = []
  readonly player: Entrant
  phase: RoundPhase = 'countdown'
  /** Countdown beat showing for the player: 3, 2, 1, then 0 = GO. */
  beat = 3
  /** Seconds since the player's GO (0 before). */
  sinceGo = 0
  /** The Round clock (s): 0 when the first car starts. */
  clock: number

  private readonly track: Track
  private readonly traffic: Traffic[]
  private readonly fader = new ResetFade()
  private readonly ctrl: Controls = { throttle: 0, steer: 0, handbrake: false, brake: 0 }
  private readonly onPlayerTeleport?: () => void
  private readonly timeLimit: number
  /** The player's car is on the start line (not during the fast-forward before the countdown). */
  private playerReady = false

  constructor(o: RoundSetup) {
    this.track = o.track
    this.course = new StageCourse(o.track)
    this.onPlayerTeleport = o.onPlayerTeleport
    this.timeLimit = Math.max(90, (this.course.length / 1000) * STAGE_TIME_LIMIT_PER_KM)
    let player: Entrant | null = null
    o.order.forEach((id, i) => {
      const isPlayer = id === PLAYER_ID
      const def = o.field.find((f) => f.id === id)
      const e: Entrant = {
        id,
        name: isPlayer ? 'YOU' : (def?.name ?? id),
        isPlayer,
        livery: def?.livery ?? null,
        slot: i * START_GAP,
        state: isPlayer ? o.playerCurr : new CarState(),
        prev: isPlayer ? o.playerPrev : new CarState(),
        run: new CarRun(this.course, RESET_PENALTY),
        ai: isPlayer ? null : new AIDriver(def?.skill ?? 0.5, o.rand),
        gone: false,
        lastThrottle: 0,
        condition: new CarCondition(o.damage?.[id] ?? noDamage(), o.rand),
      }
      this.entrants.push(e)
      if (isPlayer) player = e
    })
    if (!player) throw new Error('The start order must include the player')
    this.player = player
    this.traffic = this.entrants.map((e) => ({ s: e.state, active: false, stopped: false }))
    // The clock starts with the player's countdown, or earlier: fast-forward the cars ahead to it.
    const countdown = 3 * T.countdownBeat
    this.clock = Math.min(0, this.player.slot - countdown)
    const readyAt = this.player.slot - countdown
    while (this.clock < readyAt - 1e-9) this.stepAll(null, SIM_DT)
    this.place(this.player, this.track.startIdx)
    this.playerReady = true
    this.fader.in(0.6)
  }

  /** Black fade over the screen for the player's auto-resets (0..1). */
  get fade(): number {
    return this.fader.fade
  }

  /** One sim step with the player's controls. */
  step(c: Controls, dt: number): void {
    if (this.phase === 'done') return
    this.stepAll(c, dt)
  }

  /** Per rendered frame: the player's reset fade. */
  frame(dt: number): void {
    this.fader.frame(dt, () => {
      this.place(this.player, this.player.run.resetIdx)
      this.player.run.placed()
    })
  }

  /** Failures that started since this was last read, as [driver id, kind] (for the HUD). */
  readonly newFailures: [string, FailureKind][] = []

  /** Make a Failure happen to a driver now (testing and debugging). */
  injectFailure(id: string, kind: FailureKind): void {
    const e = this.entrants.find((x) => x.id === id)
    if (e && e.condition.fail(kind, e.state)) this.newFailures.push([id, kind])
  }

  /** The player leaves the Stage: classified as a Crash at the distance reached, and the car is taken off
   *  the Road (so it can't block the cars behind, even on the start line). */
  retire(): void {
    const r = this.player.run
    if (r.state === 'running' || r.state === 'waiting') {
      if (r.state === 'waiting') r.clear()
      r.crash(this.player.state)
      this.player.gone = true
      this.phase = 'after'
    }
  }

  /** Fast-forward headless to the end of the Round (the player must have finished, Crashed or retired). */
  skip(): void {
    if (this.phase === 'countdown' || this.phase === 'driving') this.retire()
    let guard = 0
    while (this.phase !== 'done' && guard++ < 1e7) this.stepAll(null, SIM_DT)
  }

  /** Final order: finishers by Time, then Crashed cars by distance covered. Only meaningful when done. */
  classification(): Entrant[] {
    const finished = this.entrants.filter((e) => e.run.state === 'finished').sort((a, b) => a.run.total - b.run.total)
    const crashed = this.entrants.filter((e) => e.run.state === 'crashed').sort((a, b) => b.run.distance - a.run.distance)
    const rest = this.entrants.filter((e) => e.run.state !== 'finished' && e.run.state !== 'crashed')
    return [...finished, ...crashed, ...rest]
  }

  /** The live time sheet. */
  sheet(): SheetRow[] {
    const classified = this.classification()
    const leader = classified.find((e) => e.run.state === 'finished')
    const running = this.entrants
      .filter((e) => e.run.state === 'running')
      .sort((a, b) => b.run.distance - a.run.distance)
    const waiting = this.entrants.filter((e) => e.run.state === 'waiting').sort((a, b) => a.slot - b.slot)
    const done = classified.filter((e) => e.run.state === 'finished' || e.run.state === 'crashed')
    return [...done, ...running, ...waiting].map((e) => {
      const placed = e.run.state === 'finished' || e.run.state === 'crashed'
      return {
        id: e.id,
        name: e.name,
        isPlayer: e.isPlayer,
        status: e.run.state,
        time: e.run.total,
        distance: e.run.distance,
        place: placed ? done.indexOf(e) + 1 : 0,
        gap: e.run.state === 'finished' && leader ? e.run.total - leader.run.total : null,
        failures: [...e.condition.failures],
      }
    })
  }

  /** The player's place on the Stage at checkpoint `i` among the cars that have reached it so far. */
  playerPlaceAt(i: number): number {
    const mine = this.player.run.splits[i]
    if (mine === undefined) return 0
    let ahead = 0
    for (const e of this.entrants) if (e !== this.player && e.run.splits[i] !== undefined && e.run.splits[i] < mine) ahead++
    return ahead + 1
  }

  /** Crashed cars on the Road (for the Marshals' yellow flags): where they stopped along the Stage. */
  crashed(): Entrant[] {
    return this.entrants.filter((e) => e.run.state === 'crashed')
  }

  // ── The step ──────────────────────────────────────────

  private stepAll(playerControls: Controls | null, dt: number): void {
    this.clock += dt
    // Start the cars whose slot has come.
    for (const e of this.entrants) {
      if (e.run.state !== 'waiting' || this.clock < e.slot - 1e-9) continue
      if (e.isPlayer) {
        if (this.phase === 'countdown') {
          this.phase = 'driving'
          this.beat = 0
          e.run.start()
        }
      } else if (this.startLineClear()) {
        // (A car whose slot has come waits while the line is still occupied; its Time starts when it goes.)
        this.place(e, this.track.startIdx)
        e.run.start()
      }
    }
    // Player countdown beats.
    if (this.phase === 'countdown') {
      const left = this.player.slot - this.clock
      this.beat = Math.max(1, Math.min(3, Math.ceil(left / T.countdownBeat)))
    } else this.sinceGo += dt

    // Traffic picture for the AI.
    for (let i = 0; i < this.entrants.length; i++) {
      const e = this.entrants[i]
      const t = this.traffic[i]
      t.active = this.onRoad(e)
      t.stopped = e.run.state === 'crashed'
    }

    // Drive and move every car on the Road.
    for (const e of this.entrants) {
      if (e.gone || (e.isPlayer && !this.playerReady)) continue
      const st = e.run.state
      if (st === 'crashed' || (st === 'waiting' && !(e.isPlayer && this.phase === 'countdown'))) continue
      e.prev.copyFrom(e.state)
      const c = this.ctrl
      if (e.isPlayer) {
        if (playerControls && this.phase === 'driving') {
          c.throttle = playerControls.throttle
          c.brake = playerControls.brake
          c.steer = playerControls.steer
          c.handbrake = playerControls.handbrake
        } else {
          c.throttle = c.brake = 0
          c.handbrake = false
          c.steer = playerControls && this.phase === 'countdown' ? playerControls.steer : 0
        }
      } else e.ai!.drive(e.state, this.track, this.traffic, dt, c)
      stepCar(e.state, c, this.track, dt, e.condition.mods)
      e.lastThrottle = c.throttle
    }

    // Cars touching.
    const n = this.entrants.length
    for (let i = 0; i < n; i++) {
      const a = this.entrants[i]
      if (!this.collidable(a)) continue
      for (let j = i + 1; j < n; j++) {
        const b = this.entrants[j]
        if (!this.collidable(b)) continue
        if (Math.abs(a.state.trackS - b.state.trackS) > 15) continue
        collideCars(a.state, b.state, a.run.state === 'crashed', b.run.state === 'crashed')
      }
    }

    // Damage from this step's hits and landings, and Failures.
    for (const e of this.entrants) {
      if (e.run.state !== 'running') continue
      const f = e.condition.afterStep(e.state, dt)
      if (f) this.newFailures.push([e.id, f])
    }

    // The rules for each car.
    for (const e of this.entrants) {
      if (e.run.state !== 'running') continue
      const c = this.ctrl
      c.throttle = e.lastThrottle
      const ev = e.run.step(e.state, c, dt, e.isPlayer ? !this.fader.busy : true)
      if (!e.isPlayer && e.run.state === 'running' && this.clock - e.slot > this.timeLimit) e.run.crash(e.state)
      if (ev === 'reset') {
        if (e.isPlayer) this.fader.out()
        else {
          this.place(e, e.run.resetIdx)
          e.run.placed()
        }
      } else if (ev === 'finish' && !e.isPlayer) e.gone = true
      // (TS narrowed the state to 'running' above; the step may have changed it.)
      const after = e.run.state as CarRunState
      if (e.isPlayer && (after === 'finished' || after === 'crashed')) this.phase = 'after'
    }
    if (this.phase === 'after' && this.entrants.every((e) => e.run.state === 'finished' || e.run.state === 'crashed')) this.phase = 'done'
  }

  /** Nothing within START_CLEAR metres past the start line (a car still sitting there blocks the next). */
  private startLineClear(): boolean {
    for (const e of this.entrants) {
      if (!this.collidable(e) && !(e.isPlayer && this.playerReady && e.run.state === 'running')) continue
      if (this.course.progressOf(e.state) < START_CLEAR) return false
    }
    return true
  }

  /** On the Road: started and not gone (a Crashed car stays on the Road). */
  private onRoad(e: Entrant): boolean {
    if (e.gone || (e.isPlayer && !this.playerReady)) return false
    const st = e.run.state
    return st === 'running' || st === 'crashed' || (e.isPlayer && st === 'finished')
  }

  /** Solid to other cars: on the Road, except a player who has finished (rolling to a stop). */
  private collidable(e: Entrant): boolean {
    if (e.gone || (e.isPlayer && !this.playerReady)) return false
    const st = e.run.state
    return st === 'running' || st === 'crashed' || (e.isPlayer && this.phase === 'countdown')
  }

  private place(e: Entrant, idx: number): void {
    placeCar(e.state, this.track, idx)
    e.prev.copyFrom(e.state)
    if (e.isPlayer) this.onPlayerTeleport?.()
  }
}

export interface Standing {
  id: string
  name: string
  isPlayer: boolean
  points: number
}

export interface RoundOutcome {
  /** Driver ids in finishing order. */
  order: string[]
  /** Points and prize money won this Round, per driver. */
  points: Record<string, number>
  prizes: Record<string, number>
  playerPlace: number
  standings: Standing[]
  /** That was the last Round. */
  finished: boolean
  /** Final place in the Championship (when finished), and what it unlocked. */
  finalPlace: number
  unlocked: string[]
}

export interface SessionSetup {
  championships: ChampionshipDef[]
  cars: CarOffer[]
  store: ProgressStore
  rand: () => number
  /** The car you start with. */
  startingCar: string
}

/** The whole of Championship mode: progress, entering, Rounds, standings, the shop. */
export class ChampionshipSession {
  progress: Progress
  round: RoundRun | null = null
  private readonly defs: ChampionshipDef[]
  private readonly cars: CarOffer[]
  private readonly store: ProgressStore
  private readonly rand: () => number

  constructor(o: SessionSetup) {
    this.defs = o.championships
    this.cars = o.cars
    this.store = o.store
    this.rand = o.rand
    this.progress = o.store.load() ?? {
      money: 0,
      owned: [o.startingCar],
      unlocked: o.championships.filter((c) => !c.unlockedBy).map((c) => c.id),
      season: null,
    }
    // Championships open from the start are always unlocked (content may have grown since the save).
    for (const c of o.championships) if (!c.unlockedBy && !this.progress.unlocked.includes(c.id)) this.progress.unlocked.push(c.id)
  }

  get championships(): readonly ChampionshipDef[] {
    return this.defs
  }

  def(id: string): ChampionshipDef | undefined {
    return this.defs.find((d) => d.id === id)
  }

  /** The Championship in progress. */
  get current(): ChampionshipDef | null {
    return this.progress.season ? (this.def(this.progress.season.championshipId) ?? null) : null
  }

  isUnlocked(id: string): boolean {
    return this.progress.unlocked.includes(id)
  }

  owns(carId: string): boolean {
    return this.progress.owned.includes(carId)
  }

  carClass(carId: string): string | undefined {
    return this.cars.find((c) => c.id === carId)?.carClass
  }

  /** Why you can't enter (null = you can). */
  entryProblem(champId: string, carId: string): string | null {
    const d = this.def(champId)
    if (!d) return 'No such Championship'
    if (!this.isUnlocked(champId)) return 'Locked: finish on the podium of the one before'
    if (!this.owns(carId)) return "You don't own that car"
    if (this.carClass(carId) !== d.carClass) return `Needs a ${d.carClass} car`
    if (this.progress.season) return 'Finish or abandon the Championship in progress first'
    return null
  }

  /** Start a Championship with a car. */
  enter(champId: string, carId: string): void {
    const problem = this.entryProblem(champId, carId)
    if (problem) throw new Error(problem)
    const d = this.def(champId)!
    // The field is listed fastest first; start it in reverse so the best cars go last.
    const order = d.field.map((f) => f.id).reverse()
    order.splice(Math.min(ROUND1_SLOT, order.length), 0, PLAYER_ID)
    const zero = () => Object.fromEntries(order.map((id) => [id, 0]))
    this.progress.season = {
      championshipId: champId,
      carId,
      round: 0,
      points: zero(),
      places: Object.fromEntries(order.map((id) => [id, [] as number[]])),
      money: Object.fromEntries(d.field.map((f) => [f.id, 0])),
      order,
      damage: Object.fromEntries(order.map((id) => [id, noDamage()])),
    }
    this.save()
  }

  abandon(): void {
    this.progress.season = null
    this.round = null
    this.save()
  }

  /** Buy a car: false if you can't afford it, already own it, or it doesn't exist. */
  buy(carId: string): boolean {
    const car = this.cars.find((c) => c.id === carId)
    if (!car || this.owns(carId) || this.progress.money < car.price) return false
    this.progress.money -= car.price
    this.progress.owned.push(carId)
    this.save()
    return true
  }

  /** The next Round of the Championship in progress. */
  get nextRound(): RoundDef | null {
    const s = this.progress.season
    const d = this.current
    return s && d ? (d.rounds[s.round] ?? null) : null
  }

  /** Start the next Round on its Stage (`track`, loaded by the caller), with the player's car states. */
  startRound(track: Track, playerPrev: CarState, playerCurr: CarState, onPlayerTeleport?: () => void): RoundRun {
    const s = this.progress.season
    const d = this.current
    const r = this.nextRound
    if (!s || !d || !r) throw new Error('No Round to start')
    track.weatherGrip = weatherGrip(r.weather)
    this.round = new RoundRun({ track, order: s.order, field: d.field, playerPrev, playerCurr, rand: this.rand, damage: s.damage, onPlayerTeleport })
    return this.round
  }

  /** Score the finished Round: points, prize money, standings, next start order; save. */
  closeRound(): RoundOutcome {
    const s = this.progress.season
    const d = this.current
    const run = this.round
    if (!s || !d || !run) throw new Error('No Round to close')
    if (run.phase !== 'done') run.skip()
    const order = run.classification().map((e) => e.id)
    const points: Record<string, number> = {}
    const prizes: Record<string, number> = {}
    order.forEach((id, i) => {
      points[id] = POINTS[i] ?? 0
      prizes[id] = d.prizes[i] ?? 0
      s.points[id] = (s.points[id] ?? 0) + points[id]
      ;(s.places[id] ??= []).push(i + 1)
      if (id === PLAYER_ID) this.progress.money += prizes[id]
      else s.money[id] = (s.money[id] ?? 0) + prizes[id]
    })
    // Damage carries over; Competitors repair what they can afford, worst zone first.
    const damage = (s.damage ??= {})
    for (const e of run.entrants) damage[e.id] = { ...e.condition.damage }
    for (const f of d.field) {
      const dmg = (damage[f.id] ??= noDamage())
      const zones = [...DAMAGE_ZONES].sort((a, b) => dmg[b] - dmg[a])
      for (const z of zones) {
        if (dmg[z] <= 0) break
        const price = this.quote(d, dmg, z)
        if ((s.money[f.id] ?? 0) < price) break
        s.money[f.id] -= price
        dmg[z] = 0
        if (z === 'susp') dmg.side = 0
      }
    }
    s.round++
    const standings = this.standings()
    // Reverse standings: the leader starts last.
    s.order = standings.map((st) => st.id).reverse()
    const finished = s.round >= d.rounds.length
    let finalPlace = 0
    const unlocked: string[] = []
    if (finished) {
      finalPlace = standings.findIndex((st) => st.isPlayer) + 1
      if (finalPlace <= 3) {
        for (const c of this.defs) {
          if (c.unlockedBy === d.id && !this.progress.unlocked.includes(c.id)) {
            this.progress.unlocked.push(c.id)
            unlocked.push(c.id)
          }
        }
      }
      this.progress.season = null
    }
    this.round = null
    this.save()
    return { order, points, prizes, playerPlace: order.indexOf(PLAYER_ID) + 1, standings, finished, finalPlace, unlocked }
  }

  /** The Damage a driver carries into the next Round (the player by default). */
  damageOf(id: string = PLAYER_ID): Damage {
    return this.progress.season?.damage?.[id] ?? noDamage()
  }

  /** Price to repair one zone of the player's car (0 if undamaged). */
  repairQuote(zone: DamageZone): number {
    const d = this.current
    return d ? this.quote(d, this.damageOf(), zone) : 0
  }

  /** Repair one zone of the player's car, all or nothing: false if it can't be afforded (or needs nothing). */
  repair(zone: DamageZone): boolean {
    const s = this.progress.season
    const d = this.current
    if (!s || !d) return false
    const dmg = ((s.damage ??= {})[PLAYER_ID] ??= noDamage())
    const price = this.quote(d, dmg, zone)
    if (dmg[zone] <= 0 || this.progress.money < price) return false
    this.progress.money -= price
    dmg[zone] = 0
    if (zone === 'susp') dmg.side = 0
    this.save()
    return true
  }

  private quote(d: ChampionshipDef, dmg: Damage, zone: DamageZone): number {
    return Math.round((d.repairRate ?? DEFAULT_REPAIR_RATE) * ZONE_PRICE[zone] * dmg[zone])
  }

  /** Standings of the Championship in progress (or just closed): points, then best place, then last place. */
  standings(): Standing[] {
    const s = this.progress.season
    const d = this.current
    if (!s || !d) return []
    const ids = Object.keys(s.points)
    const name = (id: string) => (id === PLAYER_ID ? 'YOU' : (d.field.find((f) => f.id === id)?.name ?? id))
    const best = (id: string) => Math.min(99, ...(s.places[id] ?? []))
    const last = (id: string) => s.places[id]?.[s.places[id].length - 1] ?? 99
    return ids
      .map((id) => ({ id, name: name(id), isPlayer: id === PLAYER_ID, points: s.points[id] ?? 0 }))
      .sort((a, b) => b.points - a.points || best(a.id) - best(b.id) || last(a.id) - last(b.id))
  }

  private save(): void {
    this.store.save(this.progress)
  }
}
