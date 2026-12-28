/**
 * Free Roam: an endless, procedurally made Road to drive for as long as you like (no clock, no Crash, no
 * Damage), whose Conditions change as you go. Pure and step-driven (no rendering).
 *
 *  - The Road is laid from the slot-car pieces, chosen by a seeded random source, in chunks of about
 *    CHUNK_LEN metres. Its overall heading stays within 90 degrees of straight up the screen (like every
 *    Stage) and each new piece is checked against the recent Road, so it never crosses itself.
 *  - Only a window of chunks around the car exists: new ones are laid ahead, old ones dropped behind, and
 *    the car simulation's Road is rebuilt for the window (distances stay continuous: `globalS`).
 *  - Far from the origin, everything is shifted back towards it so precision never suffers.
 *  - Weather changes every 1-2 km, blending over BLEND metres; Time of day cycles day, dusk, night, dawn.
 *  - Distance is forward progress along the Road; a lifetime total is kept in a store.
 */
import { ResetFade, ResetWatch } from './carRun'
import { clamp, smoothstep } from './math'
import { LEVEL, pieceLength, pieceTurn, walkArc, type Piece, type PieceKind, type Pose } from './pieces'
import { SURFACES, Track, type SurfaceName, type TrackData, type TrackPoint } from './track'
import { placeCar, stepCar, type CarState, type Controls } from './vehicle'
import { weatherGrip, WEATHERS, type Weather } from './weather'

/** Straight up the screen (degrees, as piece headings). */
const UP_DEG = 225
const CHUNK_LEN = 250
/** Chunks kept behind the car's chunk, and Road kept ahead of the car (m). */
const CHUNKS_BEHIND = 1
const AHEAD = 1500
const ROAD = { width: 14, verge: 2, island: 50 }
/** Weather changes every SEG_MIN..SEG_MAX metres, blending over BLEND. */
const SEG_MIN = 1000
const SEG_MAX = 2000
const BLEND = 300
/** Time of day: share of the cycle for day, dusk, night, dawn. */
const DAY_END = 0.45
const DUSK_END = 0.55
const NIGHT_END = 0.9
/** Lifetime distance is saved every this many metres. */
const SAVE_EVERY = 250
/** Overlap test: nearest two stretches of Road may come (m between centrelines, squared below). */
const CLEARANCE = ROAD.width + 6
/** Chunks that must be laid beyond one before its Scenery is planted, so none ends up on the Road. */
export const CHUNKS_KNOWN_AHEAD = 3

export interface RoadChunk {
  id: number
  /** Distance along the endless Road where this chunk starts (m). */
  s0: number
  length: number
  /** Centreline points, first = the chunk's start (shared with the previous chunk's last). */
  points: TrackPoint[]
  /** The chunk on its own as Stage data (for drawing it and its Scenery). */
  data: TrackData
}

export interface DistanceStore {
  load(): number
  save(total: number): void
}

export class MemoryDistanceStore implements DistanceStore {
  total = 0
  load(): number {
    return this.total
  }
  save(total: number): void {
    this.total = total
  }
}

export type DayPhase = 'day' | 'dusk' | 'night' | 'dawn'

export interface RoamConditions {
  /** Share of each Weather right now (they add up to 1). */
  weights: Record<Weather, number>
  /** The Weather with the biggest share. */
  dominant: Weather
  /** 0 = full daylight .. 1 = full night. */
  night: number
  phase: DayPhase
  /** Tyre grip from the Weather blend. */
  grip: number
}

export interface FreeRoamSetup {
  seed: number
  prev: CarState
  curr: CarState
  store: DistanceStore
  /** Shift back towards the origin beyond this distance from it (m). */
  shiftAt?: number
  /** Seconds for a full day-dusk-night-dawn cycle. */
  cycleSeconds?: number
  /** Called after the car is put somewhere new (start, auto-reset, origin shift). */
  onTeleport?: () => void
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Heading relative to straight up the screen, -180..180. */
function relUp(deg: number): number {
  return ((((deg - UP_DEG) % 360) + 540) % 360) - 180
}

/** Lays the endless Road, piece by piece, never crossing itself. */
class RoadGenerator {
  readonly pose: Pose
  /** The pieces laid so far (that are still near enough to matter), as x, z, e triples. */
  private readonly recent: number[][] = []
  private surface: SurfaceName = 'tarmac'
  private nextSurfaceAt: number
  private laid = 0
  private sideways = 0
  private level = 0
  /** Piece kinds laid, in order (for tests: the same seed gives the same Road). */
  readonly kinds: string[] = []

  constructor(private readonly rand: () => number) {
    this.pose = { x: 0, z: 0, deg: UP_DEG, e: 0 }
    this.nextSurfaceAt = 300 + rand() * 300
  }

  /** Lay pieces until at least `len` metres are added; returns the points (from the current end). */
  layChunk(len: number, opening: boolean): { points: TrackPoint[]; length: number } {
    const points: TrackPoint[] = [{ x: this.pose.x, z: this.pose.z, e: this.pose.e, surface: this.surface }]
    let length = 0
    while (length < len) {
      const p = opening ? ({ k: 'straight' } as Piece) : this.choose()
      const pts: number[] = []
      const turn = pieceTurn(p)
      const plen = pieceLength(p)
      if (this.laid >= this.nextSurfaceAt) {
        // A different Surface each time: one of the other two.
        const others = SURFACES.filter((x) => x !== this.surface)
        this.surface = others[Math.min(others.length - 1, Math.floor(this.rand() * others.length))]
        this.nextSurfaceAt = this.laid + 300 + this.rand() * 400
        points[points.length - 1].surface = this.surface
      }
      walkArc(this.pose, plen, turn, p.rise ?? 0, (x, z, e) => {
        points.push({ x, z, e })
        pts.push(x, z, e)
      })
      this.recent.push(pts)
      if (this.recent.length > 60) this.recent.shift()
      this.kinds.push(`${p.k}${p.t ?? ''}${p.rise ? (p.rise > 0 ? '^' : 'v') : ''}`)
      this.sideways = Math.abs(relUp(this.pose.deg)) === 90 ? this.sideways + 1 : 0
      this.level += Math.round((p.rise ?? 0) / LEVEL)
      length += plen
      this.laid += plen
    }
    // Measure the chunk as the sim's Road will (along its points), so distances line up exactly.
    let measured = 0
    for (let i = 1; i < points.length; i++) measured += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
    return { points, length: measured }
  }

  /** Move everything laid so far by (-dx, -dz) (an origin shift). */
  shift(dx: number, dz: number): void {
    this.pose.x -= dx
    this.pose.z -= dz
    for (const pts of this.recent) {
      for (let i = 0; i < pts.length; i += 3) {
        pts[i] -= dx
        pts[i + 1] -= dz
      }
    }
  }

  /** Pick the next piece: a mix of straights and bends, keeping heading up-screen and clear of the Road. */
  private choose(): Piece {
    const rel = relUp(this.pose.deg)
    for (let attempt = 0; attempt < 24; attempt++) {
      const r = this.rand()
      const k: PieceKind = r < 0.36 ? 'straight' : r < 0.6 ? 'bend45' : r < 0.75 ? 'bend90' : r < 0.9 ? 'large90' : 'small90'
      const p: Piece = { k }
      if (k === 'straight') {
        // Don't run sideways for long.
        if (Math.abs(rel) === 90 && this.sideways >= 2) continue
        if (this.rand() < 0.1) {
          const up = this.level <= -2 ? true : this.level >= 2 ? false : this.rand() < 0.5
          p.rise = up ? LEVEL : -LEVEL
        }
      } else {
        // Turn back towards straight up when off it; otherwise either way.
        const towardsUp: 'L' | 'R' = rel > 0 ? 'R' : 'L'
        p.t = rel !== 0 && this.rand() < 0.7 ? towardsUp : this.rand() < 0.5 ? 'L' : 'R'
        const newRel = relUp(this.pose.deg + pieceTurn(p))
        if (Math.abs(newRel) > 90) continue
      }
      if (this.clear(p)) return p
    }
    return { k: 'straight' }
  }

  /** Would piece `p` keep clear of the Road laid before (all but the last piece, which it touches)? */
  private clear(p: Piece): boolean {
    const probe = { ...this.pose }
    const pts: number[] = []
    walkArc(probe, pieceLength(p), pieceTurn(p), p.rise ?? 0, (x, z, e) => pts.push(x, z, e))
    const min2 = CLEARANCE * CLEARANCE
    for (let g = 0; g < this.recent.length - 1; g++) {
      const q = this.recent[g]
      for (let a = 0; a < pts.length; a += 3) {
        for (let b = 0; b < q.length; b += 3) {
          const dx = pts[a] - q[b]
          const dz = pts[a + 1] - q[b + 1]
          if (dx * dx + dz * dz < min2 && Math.abs(pts[a + 2] - q[b + 2]) < 4) return false
        }
      }
    }
    return true
  }
}

export class FreeRoamSession {
  /** The window of Road around the car, oldest first. */
  readonly chunks: RoadChunk[] = []
  /** The car simulation's Road for the window (rebuilt when the window moves). */
  track!: Track
  /** Bumped whenever the window (and `track`) changes. */
  version = 0
  /** Total origin shift so far, and a counter bumped on each shift. */
  shiftX = 0
  shiftZ = 0
  shiftVersion = 0
  /** Forward progress along the Road this drive (m). */
  distance = 0
  /** Lifetime total distance including this drive (m). */
  lifetime: number
  conditions: RoamConditions

  private readonly gen: RoadGenerator
  private readonly rand: () => number
  private readonly prev: CarState
  private readonly curr: CarState
  private readonly store: DistanceStore
  private readonly onTeleport?: () => void
  private readonly shiftAt: number
  private readonly cycle: number
  private readonly fader = new ResetFade()
  private readonly watch = new ResetWatch(ROAD.width / 2 + 40)
  private nextChunkId = 0
  private roadEnd = 0
  private startS = 0
  private baseLifetime: number
  private savedAt = 0
  private time = 0
  private readonly dayStart: number
  private readonly segStart: number[] = []
  private readonly segWeather: Weather[] = []

  /** The seed this Road is made from. */
  readonly seed: number

  constructor(o: FreeRoamSetup) {
    this.seed = o.seed
    this.rand = mulberry32(o.seed)
    this.gen = new RoadGenerator(this.rand)
    this.prev = o.prev
    this.curr = o.curr
    this.store = o.store
    this.onTeleport = o.onTeleport
    this.shiftAt = o.shiftAt ?? 10000
    this.cycle = o.cycleSeconds ?? 480
    this.baseLifetime = o.store.load()
    this.lifetime = this.baseLifetime
    // Start somewhere in the day.
    this.dayStart = this.rand() * DAY_END * 0.8
    // First chunk: a straight run-up behind the start, then the Road proper.
    this.addChunk(true)
    while (this.roadEnd - this.chunks[1 % this.chunks.length].s0 < AHEAD) this.addChunk(false)
    this.startS = this.chunks[1].s0
    this.segStart.push(this.startS - SEG_MAX)
    this.segWeather.push(WEATHERS[Math.floor(this.rand() * WEATHERS.length)])
    this.planWeather(this.roadEnd)
    this.rebuild()
    this.conditions = this.conditionsAt(this.startS)
    this.place(this.indexAt(this.startS))
    this.fader.in(0.6)
  }

  /** The car's distance along the endless Road (m). */
  get globalS(): number {
    return this.chunks[0].s0 + this.curr.trackS
  }

  /** Black fade over the screen (0..1) for auto-resets. */
  get fade(): number {
    return this.fader.fade
  }

  /** The kinds of piece laid so far (the same seed always gives the same Road). */
  get laidPieces(): readonly string[] {
    return this.gen.kinds
  }

  /** One sim step with the player's controls. */
  step(c: Controls, dt: number): void {
    this.time += dt
    this.conditions = this.conditionsAt(this.globalS)
    this.track.weatherGrip = this.conditions.grip
    this.track.wet = this.conditions.weights.rain
    this.prev.copyFrom(this.curr)
    stepCar(this.curr, c, this.track, dt)
    if (!this.fader.busy && this.watch.step(this.curr, c, dt)) this.fader.out()
    // Progress: forward along the Road, near it, only ever counts once.
    const g = this.globalS
    if (!this.curr.offTrack && this.curr.onIsland) this.distance = Math.max(this.distance, g - this.startS)
    this.lifetime = this.baseLifetime + this.distance
    if (this.distance - this.savedAt >= SAVE_EVERY) this.save()
    this.moveWindow()
    if (Math.abs(this.curr.x) > this.shiftAt || Math.abs(this.curr.z) > this.shiftAt) this.originShift()
  }

  /** Per rendered frame: the reset fade. */
  frame(dt: number): void {
    this.fader.frame(dt, () => {
      this.place(Math.max(0, this.curr.trackIdx - 4))
      this.watch.clear()
    })
  }

  /** Leaving Free Roam: save the lifetime total. */
  leave(): void {
    this.save()
  }

  // ── Road window ─────────────────────────────────────────

  private addChunk(opening: boolean): void {
    const { points, length } = this.gen.layChunk(opening ? CHUNK_LEN * 0.6 : CHUNK_LEN, opening)
    const s0 = this.roadEnd
    this.roadEnd += length
    this.chunks.push({
      id: this.nextChunkId++,
      s0,
      length,
      points,
      data: { name: 'free roam', ...ROAD, closed: false, start: 0, points, autoScenery: !opening },
    })
    // The Weather is chosen as far ahead as the Road exists, so a chunk is drawn already knowing its
    // Weather (snow banked on its edges) long before the car gets there.
    this.planWeather(this.roadEnd)
  }

  /** Lay Road ahead and drop it behind as the car moves; rebuild the sim's Road when it changes. */
  private moveWindow(): void {
    const g = this.globalS
    let changed = false
    while (this.chunks.length > CHUNKS_BEHIND + 1 && g > this.chunks[CHUNKS_BEHIND + 1].s0) {
      this.chunks.shift()
      changed = true
    }
    while (this.roadEnd - g < AHEAD) {
      this.addChunk(false)
      changed = true
    }
    if (changed) this.rebuild(g)
  }

  /** The sim's Road for the window; the car keeps its place on it (`keepS`: its distance along the endless
   *  Road, taken before the window changed). */
  private rebuild(keepS = 0): void {
    const points: TrackPoint[] = []
    this.chunks.forEach((c, i) => {
      for (let k = i === 0 ? 0 : 1; k < c.points.length; k++) {
        const p = c.points[k]
        // A chunk's first point carries its surface; when skipped, hand it to the next.
        if (k === 1 && i > 0 && c.points[0].surface && !p.surface) points.push({ ...p, surface: c.points[0].surface })
        else points.push(p)
      }
    })
    const obstacles = this.track?.obstacles ?? []
    this.track = new Track({ name: 'free roam', ...ROAD, closed: false, start: 0, points })
    this.track.obstacles = obstacles
    this.track.weatherGrip = this.conditions?.grip ?? 1
    this.track.wet = this.conditions?.weights.rain ?? 0
    this.version++
    if (keepS) {
      // Find the car on the new Road (full search next step) and keep its distance continuous.
      this.curr.trackIdx = -1
      this.curr.trackS = keepS - this.chunks[0].s0
    }
  }

  /** Move the world (and the car) back towards the origin. */
  private originShift(): void {
    const dx = Math.round(this.curr.x)
    const dz = Math.round(this.curr.z)
    for (const c of this.chunks) {
      for (const p of c.points) {
        p.x -= dx
        p.z -= dz
      }
    }
    this.gen.shift(dx, dz)
    this.curr.x -= dx
    this.curr.z -= dz
    this.prev.x -= dx
    this.prev.z -= dz
    this.shiftX += dx
    this.shiftZ += dz
    this.shiftVersion++
    this.track.obstacles = []
    this.rebuild(this.globalS)
    this.onTeleport?.()
  }

  // ── Conditions ──────────────────────────────────────────

  /** Choose Weather segments up to at least `s` (once chosen, a stretch's Weather never changes). */
  private planWeather(s: number): void {
    if (!this.segStart.length) return // the first segment is chosen in the constructor
    while (this.segStart[this.segStart.length - 1] < s + SEG_MAX) {
      const last = this.segWeather[this.segWeather.length - 1]
      const options = WEATHERS.filter((w) => w !== last)
      this.segWeather.push(options[Math.floor(this.rand() * options.length)])
      this.segStart.push(this.segStart[this.segStart.length - 1] + SEG_MIN + this.rand() * (SEG_MAX - SEG_MIN))
    }
  }

  /** Share of each Weather at distance `s` along the endless Road (anywhere in the window; they add up to 1). */
  weatherAt(s: number): Record<Weather, number> {
    this.planWeather(s)
    let k = 0
    while (k + 1 < this.segStart.length && this.segStart[k + 1] <= s) k++
    const weights = { clear: 0, rain: 0, snow: 0, fog: 0 } as Record<Weather, number>
    const t = smoothstep(0, 1, (s - this.segStart[k]) / BLEND)
    weights[this.segWeather[k]] += k > 0 ? t : 1
    if (k > 0) weights[this.segWeather[k - 1]] += 1 - t
    return weights
  }

  private conditionsAt(s: number): RoamConditions {
    const weights = this.weatherAt(s)
    let grip = 0
    let dominant: Weather = 'clear'
    for (const w of WEATHERS) {
      grip += weights[w] * weatherGrip(w)
      if (weights[w] > weights[dominant]) dominant = w
    }
    const f = (this.dayStart + this.time / this.cycle) % 1
    let night: number
    let phase: DayPhase
    if (f < DAY_END) [night, phase] = [0, 'day']
    else if (f < DUSK_END) [night, phase] = [smoothstep(DAY_END, DUSK_END, f), 'dusk']
    else if (f < NIGHT_END) [night, phase] = [1, 'night']
    else [night, phase] = [1 - smoothstep(NIGHT_END, 1, f), 'dawn']
    return { weights, dominant, night: clamp(night, 0, 1), phase, grip }
  }

  // ── Helpers ─────────────────────────────────────────────

  /** Road sample index at distance `s` along the endless Road. */
  private indexAt(s: number): number {
    const local = s - this.chunks[0].s0
    const ps = this.track.ps
    let i = 0
    while (i < this.track.n - 1 && ps[i] < local) i++
    return i
  }

  private place(idx: number): void {
    placeCar(this.curr, this.track, idx)
    this.prev.copyFrom(this.curr)
    this.onTeleport?.()
  }

  private save(): void {
    this.savedAt = this.distance
    this.store.save(this.baseLifetime + this.distance)
  }
}
