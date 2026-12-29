/**
 * The asset workshop (workshop.html): make and tune catalogue assets. Pick one, move its sliders or
 * reshuffle its seed, look at it beside the car in the game's own lighting by day and night, then COPY ENTRY
 * for src/assets/catalogue.json.
 */
import './workshop.css'
import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, PlaneGeometry, ShadowMaterial, Vector3 } from 'three'
import { assetProblems, buildAsset, CATALOGUE, fullSettings, RECIPES, type Asset, type AssetEntry } from '../assets/catalogue'
import { GROUPS, isChoice, TRIANGLE_LIMIT, type Settings } from '../assets/recipe'
import { applyCarTuning, carById } from '../cars'
import { assetMesh, assetThumb } from '../render/assetMesh'
import { CameraRig, SCREEN_UP } from '../render/cameraRig'
import { CarView } from '../render/carView'
import { Lighting } from '../render/lighting'
import { createScene } from '../render/scene'
import { WeatherView } from '../render/weatherView'
import { CarState } from '../sim/vehicle'

const root = document.getElementById('workshop')!
root.innerHTML = `
  <main class="view">
    <div class="bar">
      <button id="day">Day</button><button id="night">Night</button>
      <button id="left" aria-label="Turn left">⟲</button><button id="right" aria-label="Turn right">⟳</button>
      <button id="out" aria-label="Zoom out">−</button><button id="in" aria-label="Zoom in">+</button>
      <button id="solid">Solid parts</button>
    </div>
  </main>
  <aside class="panel">
    <h1>Asset workshop</h1>
    <h2>Catalogue</h2>
    <div class="grid" id="list"></div>
    <h2>Start a new one</h2>
    <div class="chips" id="recipes"></div>
    <h2 id="title"></h2>
    <div id="settings"></div>
    <div class="row"><button id="shuffle">Reshuffle</button><button id="unshuffle">Last shape</button></div>
    <label for="name">Name <input type="text" id="name" maxlength="30" autocomplete="off" /></label>
    <p class="note" id="status" aria-live="polite"></p>
    <button class="main" id="copy">Copy entry</button>
    <p class="note" id="copied" aria-live="polite"></p>
  </aside>`
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const view = root.querySelector<HTMLElement>('.view')!
const bar = root.querySelector<HTMLElement>('.bar')!

// ── The scene: the asset at the origin on the Off-road, the car facing it ──
const { renderer, scene } = createScene(view)
const rig = new CameraRig()
const cam = rig.camera
const camHome = cam.position.clone()
const lighting = new Lighting(renderer, scene, cam)
const weather = new WeatherView(scene, view, lighting)
const floor = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new ShadowMaterial({ color: '#2b2840', opacity: 0.35 }))
floor.position.y = -0.01
floor.receiveShadow = true
scene.add(floor)

const car = carById('coupe')
applyCarTuning(car)
const carState = new CarState()
const carView = new CarView(car)
scene.add(carView.root)

const holder = new Group()
scene.add(holder)
const solidLines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: '#ff3b30', depthTest: false, transparent: true }))
solidLines.renderOrder = 10
solidLines.visible = false
holder.add(solidLines)
lighting.prepareObject(scene)

// ── What is being worked on ────────────────────────────────────────────
interface Draft {
  name: string
  recipe: string
  seed: number
  settings: Settings
}
const KEY = 'raleee.workshop'
const fromEntry = (e: AssetEntry): Draft => ({ name: e.name, recipe: e.recipe, seed: e.seed, settings: fullSettings(RECIPES[e.recipe], e.settings) })
let draft = load() ?? fromEntry(CATALOGUE[0])
let asset: Asset
let mesh: Mesh | null = null
let seeds: number[] = []
let zoom = 1
let night = false

/** The last draft, if it still builds with today's recipes. */
function load(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Draft | null
    return d && typeof d.name === 'string' && !assetProblems(d).length ? { ...d, settings: fullSettings(RECIPES[d.recipe], d.settings) } : null
  } catch {
    return null
  }
}

const idOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
/** The catalogue entry this draft's name belongs to, if any. */
const existing = () => CATALOGUE.find((e) => e.name.toLowerCase() === draft.name.trim().toLowerCase())

let queued = false
function draw(): void {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    const w = view.clientWidth
    const h = view.clientHeight
    if (!w || !h) return
    // Fit the car and the asset, whichever way is tighter.
    const across = acrossScreen()
    const wide = across + CAR_ROOM / 2 + 1
    // Keep them above the buttons along the bottom.
    const clear = h - bar.offsetHeight - 12
    const half = Math.max((wide * clear) / w, across * 0.6 + tall() * 0.45 + 1, 7) / zoom
    cam.top = half
    cam.bottom = half - (2 * half * h) / clear
    cam.right = (half * w) / clear
    cam.left = -cam.right
    cam.updateProjectionMatrix()
    // Look at the middle of the pair: the car stands to the left of the asset.
    cam.position.copy(camHome).addScaledVector(SCREEN_RIGHT, -CAR_ROOM / 2)
    cam.position.y += tall() * 0.5
    cam.updateMatrixWorld()
    lighting.update(-SCREEN_UP.x * 25, 0, -SCREEN_UP.z * 25, SCREEN_UP.x, SCREEN_UP.z)
    lighting.render()
  })
}
/** Half the asset's width as the camera sees it, corner on (m). */
const acrossScreen = () => (asset.size[0] + asset.size[2]) * 0.5 * Math.SQRT1_2
/** Height of the asset as it stands here, supports and all (m). */
const tall = () => asset.size[1] + holder.position.y
/** From the asset's left edge to the car's far end (m). */
const CAR_ROOM = 13
const SCREEN_RIGHT = new Vector3(-SCREEN_UP.z, 0, SCREEN_UP.x)

function rebuild(): void {
  asset = buildAsset(draft)
  if (mesh) {
    holder.remove(mesh)
    mesh.geometry.dispose()
  }
  mesh = assetMesh(asset)
  lighting.prepareObject(mesh)
  holder.add(mesh)
  // A bridge stands on its supports, as if over a valley.
  holder.position.y = asset.low < -1 ? -asset.low : 0

  const v: number[] = []
  for (const s of asset.solids) {
    const n = s.outline.length / 2
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const [ax, az, bx, bz] = [s.outline[i * 2], s.outline[i * 2 + 1], s.outline[j * 2], s.outline[j * 2 + 1]]
      v.push(ax, s.bottom + 0.05, az, bx, s.bottom + 0.05, bz, ax, s.top, az, bx, s.top, bz, ax, s.bottom, az, ax, s.top, az)
    }
  }
  solidLines.geometry.dispose()
  solidLines.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(v, 3))

  // The car faces the asset across the screen, a car's width clear of it.
  const away = acrossScreen() + CAR_ROOM - 4.5
  carState.x = -SCREEN_RIGHT.x * away
  carState.z = -SCREEN_RIGHT.z * away
  carState.heading = Math.atan2(SCREEN_RIGHT.x, SCREEN_RIGHT.z)
  carView.update(carState, carState, 1)
  try {
    localStorage.setItem(KEY, JSON.stringify(draft))
  } catch {
    /* storage blocked: the draft lives until reload */
  }
  status()
  draw()
}

function status(): void {
  const problems = assetProblems(draft)
  const limit = TRIANGLE_LIMIT[asset.group]
  const [x, y, z] = asset.size.map((n) => n.toFixed(1))
  const old = existing()
  const el = $('status')
  el.classList.toggle('bad', problems.length > 0)
  el.textContent = problems.length
    ? `Not ready: ${problems.join('; ')}.`
    : `Ready. ${asset.shape.triangles} of ${limit} triangles, ${x} × ${z} m and ${y} m tall. ${old ? `Replaces ${old.name} in the catalogue.` : 'A new asset.'}`
  $<HTMLButtonElement>('copy').disabled = problems.length > 0
  $<HTMLButtonElement>('unshuffle').disabled = seeds.length === 0
  for (const b of $('list').querySelectorAll('button')) b.classList.toggle('on', b.dataset.id === old?.id)
}

function setTime(n: boolean): void {
  night = n
  weather.set('clear', night ? 'night' : 'day')
  carView.setLightLevel(weather.lightLevel, weather.beams, weather.night)
  $('day').classList.toggle('on', !night)
  $('night').classList.toggle('on', night)
  draw()
}

/** Show a draft: its own sliders and choices, and its name. */
function open(d: Draft): void {
  draft = d
  seeds = []
  const r = RECIPES[d.recipe]
  $('title').textContent = r.label
  $<HTMLInputElement>('name').value = d.name
  $('copied').textContent = ''
  $('settings').innerHTML = Object.entries(r.settings)
    .map(([k, s]) =>
      isChoice(s)
        ? `<label>${s.label}</label><div class="chips">${s.options.map((o) => `<button data-k="${k}" data-v="${o}">${o[0].toUpperCase()}${o.slice(1)}</button>`).join('')}</div>`
        : `<label for="s-${k}">${s.label} <output id="o-${k}"></output><input type="range" id="s-${k}" data-k="${k}" min="${s.min}" max="${s.max}" step="${s.step}" value="${d.settings[k]}" /></label>`,
    )
    .join('')
  showValues()
  rebuild()
}

function showValues(): void {
  for (const [k, v] of Object.entries(draft.settings)) {
    const out = document.getElementById(`o-${k}`)
    if (out) out.textContent = String(v)
  }
  for (const b of $('settings').querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('on', draft.settings[b.dataset.k!] === b.dataset.v)
}

function entryText(): string {
  const r = RECIPES[draft.recipe]
  // Only what differs from the recipe's defaults, so the catalogue stays readable.
  const settings = Object.fromEntries(Object.entries(draft.settings).filter(([k, v]) => v !== r.settings[k].default))
  const name = draft.name.trim() || `New ${r.label.toLowerCase()}`
  return JSON.stringify({ id: existing()?.id ?? idOf(name), name, recipe: draft.recipe, seed: draft.seed, settings })
}

// ── Panel ──────────────────────────────────────────────────────────────
const byGroup = [...CATALOGUE].sort((a, b) => GROUPS.indexOf(RECIPES[a.recipe].group) - GROUPS.indexOf(RECIPES[b.recipe].group))
for (const e of byGroup) {
  const b = document.createElement('button')
  b.dataset.id = e.id
  const img = document.createElement('img')
  img.alt = ''
  img.src = assetThumb(buildAsset(e))
  b.append(img, e.name)
  b.onclick = () => open(fromEntry(e))
  $('list').append(b)
}
for (const [id, r] of Object.entries(RECIPES)) {
  const b = document.createElement('button')
  b.textContent = r.label
  b.onclick = () => open({ name: `New ${r.label.toLowerCase()}`, recipe: id, seed: 1, settings: fullSettings(r) })
  $('recipes').append(b)
}
$('settings').addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement
  if (!el.dataset.k) return
  draft.settings[el.dataset.k] = Number(el.value)
  showValues()
  rebuild()
})
$('settings').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button')
  if (!b) return
  draft.settings[b.dataset.k!] = b.dataset.v!
  showValues()
  rebuild()
})
$('shuffle').onclick = () => {
  seeds.push(draft.seed)
  draft.seed = 1 + Math.floor(Math.random() * 99999)
  rebuild()
}
$('unshuffle').onclick = () => {
  draft.seed = seeds.pop() ?? draft.seed
  rebuild()
}
$('name').oninput = () => {
  draft.name = $<HTMLInputElement>('name').value
  rebuild()
}
$('copy').onclick = async () => {
  const text = entryText()
  const out = $('copied')
  try {
    await navigator.clipboard.writeText(text)
    out.textContent = 'Copied. Paste it to Claude to add it to the catalogue.'
  } catch {
    // No clipboard here (plain http on a phone, say): show it to copy by hand.
    out.textContent = 'Copy this and paste it to Claude:'
    const box = document.createElement('textarea')
    box.readOnly = true
    box.value = text
    out.append(box)
    box.select()
  }
}

// ── View controls ──────────────────────────────────────────────────────
const turn = (a: number) => {
  holder.rotation.y += a
  draw()
}
const zoomBy = (k: number) => {
  zoom = Math.min(4, Math.max(0.4, zoom * k))
  draw()
}
$('day').onclick = () => setTime(false)
$('night').onclick = () => setTime(true)
$('left').onclick = () => turn(-Math.PI / 12)
$('right').onclick = () => turn(Math.PI / 12)
$('out').onclick = () => zoomBy(1 / 1.25)
$('in').onclick = () => zoomBy(1.25)
$('solid').onclick = () => {
  solidLines.visible = !solidLines.visible
  $('solid').classList.toggle('on', solidLines.visible)
  draw()
}
renderer.domElement.addEventListener('pointerdown', (e) => renderer.domElement.setPointerCapture(e.pointerId))
renderer.domElement.addEventListener('pointermove', (e) => e.buttons && turn(e.movementX * 0.01))
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault()
  zoomBy(Math.exp(-e.deltaY * 0.001))
}, { passive: false })

new ResizeObserver(() => {
  renderer.setSize(view.clientWidth, view.clientHeight)
  lighting.resize(view.clientWidth, view.clientHeight)
  weather.resize(view.clientWidth, view.clientHeight)
  draw()
}).observe(view)

open(draft)
setTime(false)
