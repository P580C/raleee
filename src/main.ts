import './style.css'
import type { Group, Mesh } from 'three'
import { applyCarTuning, carById, CARS, STARTING_CAR, type CarDef } from './cars'
import championshipData from './championships.json'
import { LocalDistanceStore, LocalProgressStore } from './progress'
import { CHUNKS_KNOWN_AHEAD, FreeRoamSession } from './sim/freeRoam'
import type { Obstacle } from './sim/obstacles'
import { CompetitorViews, isOnRoad } from './render/competitorViews'
import { CrowdView } from './render/crowdView'
import { Marshals } from './render/marshals'
import { ChampionshipSession, PLAYER_ID, type ChampionshipDef, type RoundRun } from './sim/championship'
import type { FailureKind } from './sim/damage'
import { ChampionshipUi } from './ui/championshipUi'
import { Editor } from './editor/editor'
import { Sound } from './audio/sound'
import { haptic } from './input/haptics'
import { Input } from './input/input'
import { CameraRig, SCREEN_UP } from './render/cameraRig'
import { CarView } from './render/carView'
import { Lighting } from './render/lighting'
import { look, LOOKS, loadLookOverrides } from './render/look'
import { createScene } from './render/scene'
import { SkidMarks } from './render/skidMarks'
import { WeatherView } from './render/weatherView'
import { GhostView } from './render/ghostView'
import { LocalRecordStore } from './records'
import { TimeTrialRun } from './sim/timeTrial'
import { rollTime, rollWeather, weatherGrip, type TimeOfDay, type Weather } from './sim/weather'
import { Dust } from './render/dust'
import type { SwarmGeneratorView } from './render/swarmGeneratorView'
import { buildScenery, disposeScenery, obstacleLines } from './render/scenery'
import { buildGroundShadow, buildTrackView, disposeGroup } from './render/trackView'
import { buildSnowDrifts } from './render/snowDrifts'
import { Track } from './sim/track'
import { CarState, placeCar, SIM_DT, stepCar } from './sim/vehicle'
import { fingerprintOf, findTrack, listTracks, trackDataOf } from './tracks/registry'
import { loadTuningOverrides } from './tuning'
import { createDebugPanel } from './ui/debugPanel'
import { FpsMeter } from './ui/fpsMeter'
import { conditionsLabel as conditionsLabelOf, Hud, ordinal } from './ui/hud'
import { Menu } from './ui/menu'
import { loadSettings, settings } from './ui/settings'

const params = new URLSearchParams(location.search)
const debug = params.has('debug')
if (debug) {
  loadTuningOverrides()
  loadLookOverrides()
}
// ?look=soft|studio|gi|overcast|outdoor picks a lighting preset (handy on a phone without the panel).
{
  const want = params.get('look')?.toLowerCase().replace(/[^a-z]/g, '')
  const preset = want ? LOOKS.find((l) => l.label.toLowerCase().replace(/[^a-z]/g, '').startsWith(want)) : undefined
  if (preset) Object.assign(look, preset.values)
}
loadSettings()

// ── Selection (stage + car), remembered between visits ──────────────────
const SEL_KEY = 'raleee.selection'
const selection = { track: 'valley', car: 'coupe' }
try {
  Object.assign(selection, JSON.parse(localStorage.getItem(SEL_KEY) ?? '{}'))
} catch {
  /* ignore */
}
if (params.get('track')) selection.track = params.get('track')!
if (params.get('car')) selection.car = params.get('car')!
if (!findTrack(selection.track)) selection.track = listTracks()[0].id
const saveSelection = () => {
  try {
    localStorage.setItem(SEL_KEY, JSON.stringify(selection))
  } catch {
    /* ignore */
  }
}

const app = document.getElementById('app')!
const { renderer, scene } = createScene(app)
const rig = new CameraRig()
const lighting = new Lighting(renderer, scene, rig.camera)
const skids = new SkidMarks()
scene.add(skids.mesh)
const dust = new Dust()
scene.add(dust.mesh)
lighting.prepareObject(dust.mesh)

// Frame-rate meter: ?fps or ?debug. Tapping it cycles the lighting presets.
const lookName = () => LOOKS.find((l) => Object.entries(l.values).every(([k, v]) => look[k as keyof typeof look] === v))?.label ?? 'custom'
let lookIdx = Math.max(0, LOOKS.findIndex((l) => l.label === lookName()))
const fpsMeter =
  debug || params.has('fps')
    ? new FpsMeter(app, () => {
        lookIdx = (lookIdx + 1) % LOOKS.length
        Object.assign(look, LOOKS[lookIdx].values)
        lighting.apply()
        return LOOKS[lookIdx].label
      })
    : null
fpsMeter?.setLabel(lookName())
rig.shakeEnabled = settings.cameraShake

const weatherView = new WeatherView(scene, app, lighting)
/** ?weather=clear|rain|snow|fog and ?time=day|night force them (testing). */
const forceWeather = params.get('weather')
const forceTime = params.get('time')
/** The Conditions as the HUD and finish screen show them. */
let conditionsLabel = conditionsLabelOf('clear', 'day')
/** Set the weather and time of day for this race (sim grip + look + HUD). A clear day outside races. */
function setWeather(w: Weather, time: TimeOfDay = 'day'): void {
  weatherView.set(w, time)
  carView.setLightLevel(weatherView.lightLevel, weatherView.beams, weatherView.night)
  ghost.setLightLevel(weatherView.lightLevel)
  if (track) {
    track.weatherGrip = weatherGrip(w)
    track.wet = w === 'rain' ? 1 : 0
  }
  if (run) run.conditions = { weather: w, timeOfDay: time }
  sound.setRain(w === 'rain' ? 1 : 0)
  conditionsLabel = conditionsLabelOf(w, time)
  hud.setWeather(conditionsLabel)
}

/** Best Times and Ghosts, per Stage and car. */
const records = new LocalRecordStore()

/** Championship mode: progress (money, owned cars, unlocks, the season in progress) and Rounds. */
const session = new ChampionshipSession({
  championships: championshipData as ChampionshipDef[],
  cars: CARS.map((c) => ({ id: c.id, carClass: c.carClass, price: c.price })),
  store: new LocalProgressStore(),
  rand: Math.random,
  startingCar: STARTING_CAR,
})
// Any car can go Free Roaming; Time Trial (menu RACE) needs one you own.

const sound = new Sound()
const input = new Input(app)
const hud = new Hud(app, () => input.requestRestart(), () => back(), debug)
if (debug)
  createDebugPanel(app, () => lighting.apply(), () => {
    rig.shakeEnabled = settings.cameraShake
    input.touch?.refreshMode()
    sound.setEnabled(settings.sound)
  }, (id) => sound.overrideEngine(id))

const prev = new CarState()
const curr = new CarState()

// ── Car ────────────────────────────────────────────────────────────────
let carDef: CarDef = carById(selection.car)
let carView: CarView
let ghost: GhostView
function setCar(def: CarDef): void {
  carDef = def
  applyCarTuning(def)
  sound.setEngine(def.engineSim, def.engine ?? 'rally', def.idleTick)
  if (carView) {
    scene.remove(carView.root, ghost.view.root)
    carView.dispose()
    ghost.dispose()
  }
  ghost = new GhostView(def)
  ghost.setLightLevel(weatherView.lightLevel)
  lighting.prepareObject(ghost.view.root)
  scene.add(ghost.view.root)
  carView = new CarView(def)
  weatherView.beamMask.nose = carView.beamStart
  carView.setLightLevel(weatherView.lightLevel, weatherView.beams, weatherView.night)
  lighting.prepareObject(carView.root)
  scene.add(carView.root)
  carView.update(curr, curr, 1)
}
setCar(carDef)

// ── Stage ──────────────────────────────────────────────────────────────
let track: Track
let run: TimeTrialRun
let trackGroup: Group | null = null
let sceneryGroup: Group | null = null
/** The Stage's Crowds (their mesh is in sceneryGroup). */
let crowds: CrowdView | null = null
/** The Stage's swarm generators (their meshes are in sceneryGroup). */
let swarm: SwarmGeneratorView | null = null
/** Every car on the Road, for the Crowds (reused). */
const crowdCars: CarState[] = []
let debugLines: Group | null = null
let loadedId = ''

function placeAtStart(): void {
  placeCar(curr, track, track.startIdx)
  prev.copyFrom(curr)
  carView.update(curr, curr, 1)
  rig.snap(curr.x, curr.y, curr.z)
  skids.clear()
  dust.clear()
}

/** Build a stage (skipped if it's already loaded, unless `force`: the editor may have changed it). */
function loadStage(id: string, force = false): void {
  const entry = findTrack(id) ?? listTracks()[0]
  if (!force && entry.id === loadedId) {
    placeAtStart()
    return
  }
  loadedId = entry.id
  if (trackGroup) {
    scene.remove(trackGroup)
    disposeGroup(trackGroup)
  }
  if (sceneryGroup) {
    scene.remove(sceneryGroup)
    disposeScenery(sceneryGroup)
    sceneryGroup = null
  }
  if (debugLines) {
    scene.remove(debugLines)
    disposeGroup(debugLines)
    debugLines = null
  }
  const data = trackDataOf(entry)
  track = new Track(data)
  weatherView.setTrack(track)
  trackGroup = buildTrackView(track)
  lighting.prepareObject(trackGroup)
  scene.add(trackGroup)
  run = new TimeTrialRun({
    track,
    prev,
    curr,
    stageId: entry.id,
    fingerprint: fingerprintOf(entry),
    store: records,
    onTeleport: () => {
      carView.update(curr, curr, 1)
      rig.snap(curr.x, curr.y, curr.z)
      skids.breakAll()
      dust.clear()
    },
  })
  placeAtStart()
  const { group, obstacles, swarm: machines } = buildScenery(track, data)
  track.obstacles = obstacles
  swarm?.dispose()
  swarm = machines
  track.movers = swarm?.swarm.solids ?? []
  crowds?.dispose()
  crowds = CrowdView.of(track, data.crowd)
  if (crowds) group.add(crowds.mesh)
  lighting.prepareObject(group)
  scene.add(group)
  sceneryGroup = group
  if (debug) scene.add((debugLines = obstacleLines(obstacles)))
}
loadStage(selection.track)

// ── Modes: menu → race, menu ↔ editor → test drive ─────────────────────
type Mode = 'menu' | 'race' | 'editor' | 'champ' | 'round' | 'roam'
let mode: Mode = 'menu'
/** Test-driving from the editor: the back button returns there. */
let testingFrom: string | null = null

const menu = new Menu(app, {
  selectTrack(id) {
    selection.track = id
    saveSelection()
    loadStage(id)
  },
  selectCar(id) {
    selection.car = id
    saveSelection()
    setCar(carById(id))
  },
  race: () => startRace(),
  edit: (id) => openEditor(id),
  bestFor(trackId, carId) {
    const entry = findTrack(trackId)
    const rec = records.get(trackId, carId)
    return entry && rec && rec.fingerprint === fingerprintOf(entry) ? rec.time : null
  },
  championship: () => openChampionship(),
  freeRoam: () => startRoam(),
  owns: (carId) => session.owns(carId),
  sound: (on) => sound.setEnabled(on),
})

// ── Championship: screens, the Round being driven, Competitors' cars and Marshals ──
let round: RoundRun | null = null
/** Splits already shown in this Round, and whether the time sheet is up. */
let roundSplits = 0
let sheetShown = false
/** Paused behind the "leave the Round?" confirm. */
let roundPaused = false
const competitorViews = new CompetitorViews(scene, (o) => lighting.prepareObject(o))
const marshals = new Marshals(scene)
const champUi = new ChampionshipUi(app, session, CARS, (id) => findTrack(id)?.name ?? id, {
  menu: () => showMenu(),
  startRound: () => startRound(),
  skip() {
    if (!round) return
    round.skip()
    champUi.showSheet(round)
  },
  closeRound: () => closeRound(),
  retire() {
    if (!round) return
    round.retire()
    roundPaused = false
    sheetShown = true
    champUi.showSheet(round)
  },
  resume() {
    roundPaused = false
    champUi.hide()
  },
})

/** The Failure pop-up text. */
function failureText(kind: FailureKind, gear: number): string {
  if (kind === 'stuckGear') return `STUCK IN ${ordinal(gear)}!`
  return { puncture: 'PUNCTURE!', overheating: 'OVERHEATING!', suspension: 'SUSPENSION FAILURE!', lights: 'LIGHTS FAILURE!' }[kind]
}

/** The player's car back to undamaged looks (outside Championship Rounds). */
function clearCarCondition(): void {
  carView.damageBody = 0
  carView.punctureCorner = -1
  carView.lightsOut = false
  hud.setDamage(null)
}

// ── Free Roam: the endless Road, streamed in chunks ──────────────────────
let free: FreeRoamSession | null = null
const distanceStore = new LocalDistanceStore()
/** Drawn chunks of Road (and their Scenery and its obstacles), by chunk id. */
const roamChunks = new Map<number, { road: Group; scenery: Group; obstacles: Obstacle[] }>()
/** One ground shadow catcher for the whole window of Road (per-chunk ones overlap and stripe). */
let roamGround: Mesh | null = null
/** Points of neighbouring chunks drawn either side of a chunk for context (~4 m apart). */
const CHUNK_CONTEXT = 12
let roamVersion = -1
let roamShift = -1
/** Last Conditions pushed to the look (quantised, so the lighting isn't redone every frame). */
let roamLookKey = ''
/** The next look update starts the rain and snow afresh (a new drive). */
let roamFresh = true

function startRoam(): void {
  mode = 'roam'
  menu.hide()
  setRaceUi(true)
  hud.hideResult()
  hud.setBackLabel('MENU')
  hud.setRestartVisible(false)
  clearCarCondition()
  ghost.setRecord(null)
  // The menu's Stage is hidden; Free Roam draws its own Road.
  if (trackGroup) trackGroup.visible = false
  if (sceneryGroup) sceneryGroup.visible = false
  if (debugLines) debugLines.visible = false
  free = new FreeRoamSession({
    seed: Math.floor(Math.random() * 1e9),
    prev,
    curr,
    store: distanceStore,
    // ?roamCycle=<seconds> speeds up the day-night cycle (testing).
    cycleSeconds: Number(params.get('roamCycle')) || undefined,
    onTeleport: () => {
      carView.update(curr, curr, 1)
      rig.snap(curr.x, curr.y, curr.z)
      skids.breakAll()
      dust.clear()
    },
  })
  // Free Roam draws its own snow drifts, per chunk of Road.
  weatherView.setTrack(null)
  roamVersion = roamShift = -1
  roamLookKey = ''
  roamFresh = true
  skids.clear()
  dust.clear()
  syncRoam()
  carView.update(curr, curr, 1)
  rig.snap(curr.x, curr.y, curr.z)
  input.consumeRestart()
  input.consumeBack()
}

/** Draw the chunks in the window (and drop the rest); feed their Scenery to the sim. */
function syncRoam(): void {
  const f = free!
  if (f.shiftVersion !== roamShift) {
    // The world moved back towards the origin: redraw everything in the new place.
    roamShift = f.shiftVersion
    clearRoamChunks()
    skids.clear()
  }
  roamVersion = f.version
  const live = new Set(f.chunks.map((c) => c.id))
  for (const [id, v] of roamChunks) {
    if (live.has(id)) continue
    scene.remove(v.road)
    disposeGroup(v.road)
    scene.remove(v.scenery)
    disposeScenery(v.scenery)
    roamChunks.delete(id)
  }
  f.chunks.forEach((chunk, k) => {
    if (roamChunks.has(chunk.id)) return
    // Wait until a few more are laid (it's far ahead), so this one's far end can blend into the next and
    // nothing is planted where the Road is about to come back past it.
    if (k + CHUNKS_KNOWN_AHEAD >= f.chunks.length) return
    const next = f.chunks[k + 1]
    const prevChunk = f.chunks[k - 1]
    // Drawn with a few metres of its neighbours either side, but only its own stretch: Surface colours,
    // the line's shape and the dashes then join up exactly at the boundaries.
    const sliceStart = prevChunk ? Math.max(0, prevChunk.points.length - 1 - CHUNK_CONTEXT) : 0
    const before = prevChunk ? prevChunk.points.slice(sliceStart, -1) : []
    const after = next.points.slice(1, CHUNK_CONTEXT + 1)
    // The Surface in effect where the context starts (every chunk marks its own first point).
    let firstSurface = chunk.points[0].surface
    if (prevChunk) for (let i = 0; i <= sliceStart; i++) firstSurface = prevChunk.points[i].surface ?? firstSurface
    const ctxPoints = [...before, ...chunk.points, ...after].map((p, i) => (i === 0 && firstSurface ? { ...p, surface: firstSurface } : p))
    // The next chunk's Surface starts at its first point, which is this chunk's last (the context after it
    // skips that shared point): without this, a change right at the boundary is drawn faded on one side only.
    const last = before.length + chunk.points.length - 1
    if (next.points[0].surface) ctxPoints[last] = { ...ctxPoints[last], surface: next.points[0].surface }
    const ctxTrack = new Track({ ...chunk.data, points: ctxPoints, autoScenery: false })
    let lead = 0
    for (let i = 1; i <= before.length; i++) lead += Math.hypot(ctxPoints[i].x - ctxPoints[i - 1].x, ctxPoints[i].z - ctxPoints[i - 1].z)
    let from = 0
    while (from < ctxTrack.n - 1 && ctxTrack.ps[from] < lead) from++
    let to = from
    while (to < ctxTrack.n - 1 && ctxTrack.ps[to] < lead + chunk.length) to++
    const road = buildTrackView(ctxTrack, { chequers: false, ground: false, from: Math.max(0, from - 1), to, dashOffset: chunk.s0 - lead })
    // Snow banked on the edges wherever it will be snowing: the Weather ahead is already chosen, so the
    // drifts are there (growing in as the snow does) long before the car arrives.
    const sOffset = chunk.s0 - lead
    const drifts = buildSnowDrifts(ctxTrack, {
      from: Math.max(0, from - 1),
      to,
      sOffset,
      seed: f.seed,
      amount: (i) => f.weatherAt(sOffset + ctxTrack.ps[i]).snow,
    })
    if (drifts) road.add(drifts)
    const t = new Track(chunk.data)
    lighting.prepareObject(road)
    scene.add(road)
    const { group, obstacles } = buildScenery(t, { autoScenery: chunk.data.autoScenery, road: f.track, seed: chunk.id })
    lighting.prepareObject(group)
    scene.add(group)
    roamChunks.set(chunk.id, { road, scenery: group, obstacles })
  })
  // The ground shadow catcher for the whole window, as one mesh.
  if (roamGround) {
    scene.remove(roamGround)
    roamGround.geometry.dispose()
  }
  roamGround = buildGroundShadow(f.track)
  lighting.prepareObject(roamGround)
  scene.add(roamGround)
  roamObstacles()
  roamLookKey = '' // re-apply the look (night switches off the new chunks' self-glow)
}

function roamObstacles(): void {
  if (!free) return
  free.track.obstacles = [...roamChunks.values()].flatMap((v) => v.obstacles)
}

function clearRoamChunks(): void {
  if (roamGround) {
    scene.remove(roamGround)
    roamGround.geometry.dispose()
    roamGround = null
  }
  for (const v of roamChunks.values()) {
    scene.remove(v.road)
    disposeGroup(v.road)
    scene.remove(v.scenery)
    disposeScenery(v.scenery)
  }
  roamChunks.clear()
}

/** Leave Free Roam (saving the lifetime distance). */
function leaveRoam(): void {
  free?.leave()
  free = null
  clearRoamChunks()
  // Back to the menu's Stage (its drifts are rebuilt the next time it snows there).
  if (track) weatherView.setTrack(track)
  showMenu()
}

/** Push the blended Conditions to the look and HUD when they've moved enough to notice. */
function roamLook(): void {
  const c = free!.conditions
  const q = (v: number) => Math.round(v * 50) / 50
  const key = `${q(c.weights.clear)}|${q(c.weights.rain)}|${q(c.weights.snow)}|${q(c.weights.fog)}|${q(c.night)}`
  if (key !== roamLookKey) {
    roamLookKey = key
    weatherView.setBlend(c.weights, c.night, roamFresh)
    roamFresh = false
    carView.setLightLevel(weatherView.lightLevel, weatherView.beams, weatherView.night)
    sound.setRain(c.weights.rain)
  }
  const base = conditionsLabelOf(c.dominant, c.night > 0.5 ? 'night' : 'day')
  const label = c.phase === 'dusk' ? `DUSK · ${base}` : c.phase === 'dawn' ? `DAWN · ${base}` : base
  hud.setWeather(`TOTAL ${(free!.lifetime / 1000).toFixed(1)} km · ${label}`)
}

function openChampionship(): void {
  mode = 'champ'
  menu.hide()
  setRaceUi(false)
  hud.hideResult()
  champUi.showList()
}

/** Drive the next Round: its Stage, Conditions and your entered car. */
function startRound(): void {
  const r = session.nextRound
  const season = session.progress.season
  if (!r || !season) return
  champUi.hide()
  mode = 'round'
  if (carDef.id !== season.carId) setCar(carById(season.carId))
  loadStage(r.stage, true)
  setWeather(r.weather, r.timeOfDay)
  round = session.startRound(track, prev, curr, () => {
    carView.update(curr, curr, 1)
    rig.snap(curr.x, curr.y, curr.z)
    skids.breakAll()
    dust.clear()
  })
  const classCar = CARS.find((c) => c.carClass === session.current!.carClass) ?? carDef
  competitorViews.setRound(round, classCar, weatherView.lightLevel, weatherView.beams)
  marshals.clear()
  if (trackGroup) trackGroup.visible = true
  if (sceneryGroup) sceneryGroup.visible = true
  carView.root.visible = true
  skids.mesh.visible = true
  skids.clear()
  dust.clear()
  ghost.setRecord(null)
  hud.hideResult()
  hud.setBackLabel('MENU')
  hud.setRestartVisible(false)
  setRaceUi(true)
  roundSplits = 0
  swarm?.reset()
  sheetShown = false
  roundPaused = false
  input.consumeRestart()
  input.consumeBack()
}

/** Score the finished Round and show the result. */
function closeRound(): void {
  if (!round) return
  const outcome = session.closeRound()
  round = null
  competitorViews.clear()
  marshals.clear()
  clearCarCondition()
  mode = 'champ'
  setRaceUi(false)
  setWeather('clear')
  champUi.showResult(outcome)
}

const editor = new Editor(app, {
  scene,
  rig,
  lighting,
  canvas: renderer.domElement,
  exit(trackId) {
    editor.close()
    if (trackId) selection.track = trackId
    if (!findTrack(selection.track)) selection.track = listTracks()[0].id
    saveSelection()
    showMenu(true)
  },
  test(trackId) {
    editor.close()
    testingFrom = trackId
    selection.track = trackId
    saveSelection()
    startRace(true)
  },
})

function setRaceUi(on: boolean): void {
  hud.setVisible(on)
  input.touch?.setVisible(on)
}

function showMenu(fromEditor = false): void {
  mode = 'menu'
  testingFrom = null
  setRaceUi(false)
  champUi.hide()
  round = null
  competitorViews.clear()
  marshals.clear()
  clearCarCondition()
  hud.setRestartVisible(true)
  if (carDef.id !== selection.car) setCar(carById(selection.car))
  loadStage(selection.track, fromEditor)
  setWeather('clear')
  if (sceneryGroup) sceneryGroup.visible = true
  carView.root.visible = true
  skids.mesh.visible = true
  if (trackGroup) trackGroup.visible = true
  ghost.setRecord(null)
  hud.hideResult()
  menu.show(selection.track, selection.car)
}

function startRace(fromEditor = false): void {
  mode = 'race'
  menu.hide()
  loadStage(selection.track, fromEditor)
  // A new roll every time you load into a race; retry keeps it.
  setWeather(rollWeather(Math.random(), forceWeather), rollTime(Math.random(), forceTime))
  if (trackGroup) trackGroup.visible = true
  if (sceneryGroup) sceneryGroup.visible = true
  carView.root.visible = true
  skids.mesh.visible = true
  hud.setBackLabel(testingFrom ? 'EDIT' : 'MENU')
  hud.setRestartVisible(true)
  setRaceUi(true)
  run.carId = carDef.id
  // Editor test drives don't save best Times or Ghosts.
  run.save = testingFrom === null
  restartRun()
  input.consumeRestart()
  input.consumeBack()
}

/** Splits already shown, and whether the run's end screen is up. */
let shownSplits = 0
let endShown = false

/** Back to the countdown on the same Stage, car and Conditions (RETRY, R, the restart button). */
function restartRun(): void {
  run.restart()
  // A test drive from the editor always has them where they were placed.
  crowds?.reset(testingFrom ? 1 : undefined)
  swarm?.reset()
  ghost.setRecord(run.best)
  skids.clear()
  dust.clear()
  shownSplits = 0
  endShown = false
  hud.hideResult()
}

function openEditor(trackId: string | null): void {
  mode = 'editor'
  menu.hide()
  setRaceUi(false)
  // The editor draws its own copy of the stage; hide the race scene.
  carView.root.visible = false
  skids.mesh.visible = false
  dust.clear()
  if (trackGroup) trackGroup.visible = false
  if (sceneryGroup) sceneryGroup.visible = false
  if (debugLines) debugLines.visible = false
  setWeather('clear')
  ghost.setRecord(null)
  hud.hideResult()
  editor.open(trackId)
}

/** HUD back button / Escape: from a test drive back to the editor, otherwise to the menu. In a
 *  Championship Round it asks first (leaving counts as a Crash). */
function back(): void {
  if (mode === 'roam') return leaveRoam()
  if (mode === 'round') {
    if (round && (round.phase === 'countdown' || round.phase === 'driving')) {
      roundPaused = true
      champUi.confirmRetire()
    }
    return
  }
  if (mode !== 'race') return
  if (testingFrom) openEditor(testingFrom)
  else showMenu()
}

if (debug)
  (window as unknown as Record<string, unknown>).raleee = {
    look,
    lighting,
    renderer,
    skids,
    rig,
    editor,
    session,
    /** The Championship Round being driven (inject Failures: raleee.round.injectFailure('player', 'puncture')). */
    get round() {
      return round
    },
    get free() {
      return free
    },
    /** The Stage's swarm generators (raleee.swarm.swarm.step(10) moves them on 10 s). */
    get swarm() {
      return swarm
    },
    /** Put the car on the Road `s` metres past the start line (looking at part of a Stage). */
    jump(s: number) {
      let i = track.startIdx
      while (i < track.n - 1 && track.ps[i] < track.ps[track.startIdx] + s) i++
      placeCar(curr, track, i)
      prev.copyFrom(curr)
      rig.snap(curr.x, curr.y, curr.z)
    },
    /** Free Roam: jump `m` metres along the Road. */
    roamJump(m: number) {
      if (!free) return
      const t = free.track
      let i = 0
      while (i < t.n - 1 && t.ps[i] < curr.trackS + m) i++
      placeCar(curr, t, i)
      prev.copyFrom(curr)
      rig.snap(curr.x, curr.y, curr.z)
    },
  }

function resize(): void {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(w, h)
  rig.resize(w, h)
  lighting.resize(w, h)
  weatherView.resize(w, h)
}
window.addEventListener('resize', resize)
resize()
showMenu()
if (params.has('race')) startRace()

// Block page gestures (scroll, pinch-zoom, double-tap zoom, long-press menus) outside the tuning panel.
const inPanel = (e: Event) => e.target instanceof Element && e.target.closest('.dbg-panel') !== null
document.addEventListener('touchmove', (e) => !inPanel(e) && e.preventDefault(), { passive: false })
document.addEventListener('gesturestart', (e) => e.preventDefault())
document.addEventListener('dblclick', (e) => e.preventDefault())
document.addEventListener('contextmenu', (e) => e.preventDefault())

let acc = 0
let last = performance.now()
let grassBefore = false
/** Countdown beat last beeped (-1 = none yet). */
let lastBeat = -1

function frame(now: number): void {
  requestAnimationFrame(frame)
  const frameMs = now - last
  last = now
  const dt = Math.min(frameMs / 1000, 0.25)

  const c = input.update()
  let simMs = 0
  if (mode === 'race') {
    if (input.consumeBack()) back()
    if (input.consumeRestart()) restartRun()
  } else if (mode === 'round') {
    if (input.consumeBack()) back()
    input.consumeRestart() // no retries in Championship
  } else if (mode === 'roam') {
    input.consumeRestart()
    if (input.consumeBack()) leaveRoam()
  }
  if ((mode === 'race' || mode === 'round' || (mode === 'roam' && free)) && !(mode === 'round' && (!round || roundPaused))) {
    // Fixed-timestep simulation; render interpolates between the last two states.
    const simStart = performance.now()
    acc += dt
    while (acc >= SIM_DT) {
      if (mode !== 'roam') swarm?.swarm.step(SIM_DT)
      if (mode === 'round') round!.step(c, SIM_DT)
      else if (mode === 'roam') free!.step(c, SIM_DT)
      else {
        prev.copyFrom(curr)
        run.filterControls(c)
        stepCar(curr, c, track, SIM_DT)
        run.stepRules(c, SIM_DT)
      }
      acc -= SIM_DT
    }
    simMs = performance.now() - simStart
    if (mode === 'round') round!.frame(dt)
    else if (mode === 'roam') {
      free!.frame(dt)
      if (free!.version !== roamVersion) syncRoam()
      roamLook()
    } else run.frame(dt)

    // Feedback events.
    if (curr.landImpact > 0) {
      if (curr.landImpact > 2) {
        rig.addShake(Math.min(0.8, curr.landImpact / 14))
        haptic(Math.min(40, 10 + curr.landImpact * 3))
        sound.impact(curr.landImpact, true)
      }
      curr.landImpact = 0
    }
    // Hits: haptic only (the body knock in the sim shows the impact; no camera shake).
    if (curr.hitImpact > 0) {
      if (curr.hitImpact > 2) {
        haptic(Math.min(60, 15 + curr.hitImpact * 3))
        sound.impact(curr.hitImpact)
      }
      curr.hitImpact = 0
    }
    const onGrass = curr.wheelsOnGrass >= 2 && curr.speed > 5
    if (onGrass && !grassBefore) haptic(12)
    grassBefore = onGrass

    sound.update(dt, curr, c)
    const beat = mode === 'round' ? round!.beat : mode === 'race' ? run.beat : -1
    if (beat !== lastBeat) {
      if (beat >= 0) sound.beep(beat)
      lastBeat = beat
    }

    const alpha = acc / SIM_DT
    carView.update(prev, curr, alpha)
    skids.update(carView.wheelGround, curr.skidF, curr.skidR)
    dust.update(dt, carView.wheelGround, curr)
    rig.update(dt, carView.pos.x, carView.pos.y, carView.pos.z, curr.vx, curr.vz)
    weatherView.update(dt, rig.camera, carView.pos, carView.root.rotation.y)
    if (mode !== 'roam') swarm?.update(SIM_DT - acc, curr.x, curr.z)
    if (crowds && mode !== 'roam') {
      crowdCars.length = 0
      crowdCars.push(curr)
      if (mode === 'round') for (const e of round!.entrants) if (!e.isPlayer && isOnRoad(e)) crowdCars.push(e.state)
      crowds.update(dt, crowdCars, curr.x, curr.z)
    }
    hud.setSpeed(curr.speed)
    hud.tick(dt)
    if (mode === 'roam') {
      hud.setDistance(free!.distance)
      hud.setFade(free!.fade)
      hud.setCountdown(false, 0, 9)
    } else if (mode === 'round') {
      const r = round!
      const me = r.player.run
      // Damage and Failures: your car's looks, the indicator, pop-ups, and smoke from hot engines.
      const cond = r.player.condition
      carView.damageBody = cond.damage.body
      carView.punctureCorner = cond.punctureCorner
      carView.lightsOut = cond.has('lights')
      hud.setDamage(cond.damage)
      for (const [id, kind] of r.newFailures) {
        if (id !== PLAYER_ID) continue
        hud.showFailure(failureText(kind, cond.stuckGear))
        haptic(50)
      }
      r.newFailures.length = 0
      for (const e of r.entrants) {
        if (e.condition.overheatT < 0 || e.gone || (e.run.state !== 'running' && e.run.state !== 'crashed')) continue
        if (Math.abs(e.state.x - carView.pos.x) > 120 || Math.abs(e.state.z - carView.pos.z) > 120) continue
        const fx = Math.sin(e.state.heading)
        const fz = Math.cos(e.state.heading)
        dust.smoke(e.state.x + fx * 3, e.state.y + 1.6, e.state.z + fz * 3, e.state.vx, e.state.vz, dt)
      }
      competitorViews.update(r, alpha, carView.pos.x, carView.pos.z)
      marshals.update(r, track, dt)
      hud.setTime(me.total)
      hud.setFade(r.fade)
      hud.setCountdown(r.phase === 'countdown', r.beat, r.sinceGo)
      while (roundSplits < me.splits.length) {
        hud.showSplit(roundSplits, { time: me.splits[roundSplits], delta: null }, r.playerPlaceAt(roundSplits))
        sound.split(null)
        roundSplits++
      }
      if (!sheetShown && (r.phase === 'after' || r.phase === 'done')) {
        sheetShown = true
        if (me.state === 'crashed') haptic(80)
        else if (me.state === 'finished') sound.finish()
        champUi.showSheet(r)
      }
      if (sheetShown) champUi.updateSheet(r, dt)
    } else {
      hud.setTime(run.time)
      hud.setFade(run.fade)
      hud.setCountdown(run.phase === 'countdown', run.beat, run.sinceGo)
      while (shownSplits < run.splits.length) {
        const sp = run.splits[shownSplits]
        hud.showSplit(shownSplits++, sp)
        sound.split(sp.delta === null ? null : sp.delta < 0)
      }
      if (!endShown && (run.phase === 'finished' || run.phase === 'crashed')) {
        endShown = true
        const backLabel = testingFrom ? 'EDIT' : 'MENU'
        if (run.phase === 'finished') {
          hud.showFinish(run.result!, conditionsLabel, backLabel)
          sound.finish()
        } else {
          hud.showCrashed(run.distance, run.length, backLabel)
          haptic(80)
        }
      }
      ghost.update(run.sinceGo)
    }
    if (debug) {
      hud.perf(
        frameMs,
        `slip ${curr.slipAngle.toFixed(2)}  air ${curr.grounded ? '-' : curr.airTime.toFixed(2)}  grass ${curr.wheelsOnGrass}  steer ${c.steer.toFixed(2)}`,
      )
    }
    lighting.update(carView.pos.x, carView.pos.y, carView.pos.z, SCREEN_UP.x, SCREEN_UP.z)
  } else if (mode === 'editor') {
    acc = 0
    sound.silence()
    hud.setFade(0)
    editor.update()
    lighting.update(editor.focus.x, editor.focus.y, editor.focus.z, SCREEN_UP.x, SCREEN_UP.z)
  } else {
    // Menu: the car waits on the start line.
    acc = 0
    sound.silence()
    hud.setFade(0)
    rig.update(dt, carView.pos.x, carView.pos.y, carView.pos.z, 0, 0)
    lighting.update(carView.pos.x, carView.pos.y, carView.pos.z, SCREEN_UP.x, SCREEN_UP.z)
  }
  const renderStart = performance.now()
  lighting.miniatureOn = settings.miniature && mode !== 'editor'
  lighting.render()
  fpsMeter?.frame(frameMs, simMs, performance.now() - renderStart)
}
requestAnimationFrame(frame)
