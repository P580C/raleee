/**
 * Title menu: pick a mode (Time Trial for now; Championship and Free Roam are coming), a Stage and a car,
 * then RACE (or open the Stage editor). Stage cards show your best Time with the selected car. The 3D scene stays live
 * behind it, showing the chosen car on the chosen stage's start line.
 */
import { CARS } from '../cars'
import { carThumb } from '../render/carThumb'
import { listTracks, trackDataOf, isPieceTrack, type TrackEntry } from '../tracks/registry'
import { Track, type TrackData } from '../sim/track'
import { formatTime } from './hud'
import { saveSettings, settings } from './settings'

export interface MenuActions {
  selectTrack(id: string): void
  selectCar(id: string): void
  race(): void
  /** Open the editor on a stage (null = a new one). */
  edit(trackId: string | null): void
  /** Best Time on a Stage with a car, or null if not driven yet (or the Stage changed since). */
  bestFor(trackId: string, carId: string): number | null
  /** Open Championship mode. */
  championship(): void
  /** Start Free Roam with the selected car. */
  freeRoam(): void
  /** Whether you own a car (Time Trial needs one you own; Free Roam takes any). */
  owns(carId: string): boolean
  /** The sound setting changed. */
  sound(on: boolean): void
}

const ISO = Math.SQRT1_2
const SIN_PITCH = Math.sin((35 * Math.PI) / 180)

/** Track outline as the game camera sees it: screen x = along (1, 0, -1), screen y = down the screen. */
function drawThumb(canvas: HTMLCanvasElement, data: TrackData): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = canvas.clientWidth || 110
  const h = canvas.clientHeight || 120
  canvas.width = w * dpr
  canvas.height = h * dpr
  const g = canvas.getContext('2d')!
  g.scale(dpr, dpr)
  const pts = data.points.map((p) => [(p.x - p.z) * ISO, (p.x + p.z) * ISO * SIN_PITCH - p.e * 0.8])
  // Skip most of the lead-in (piece stages start 200 m back) so the stage itself fills the card.
  const startAt = data.start ? Math.max(0, Math.floor((data.start - 30) / 4)) : 0
  const view = pts.slice(Math.min(startAt, pts.length - 2))
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const [x, y] of view) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const pad = 10
  const k = Math.min((w - pad * 2) / Math.max(1, x1 - x0), (h - pad * 2) / Math.max(1, y1 - y0))
  const ox = (w - (x1 - x0) * k) / 2 - x0 * k
  const oy = (h - (y1 - y0) * k) / 2 - y0 * k
  const path = () => {
    g.beginPath()
    view.forEach(([x, y], i) => (i ? g.lineTo(x * k + ox, y * k + oy) : g.moveTo(x * k + ox, y * k + oy)))
  }
  g.lineJoin = 'round'
  g.lineCap = 'round'
  path()
  g.strokeStyle = '#ffffff'
  g.lineWidth = 7
  g.stroke()
  path()
  g.strokeStyle = '#53555e'
  g.lineWidth = 4.5
  g.stroke()
  const [sx, sy] = view[0]
  g.fillStyle = '#e0563f'
  g.beginPath()
  g.arc(sx * k + ox, sy * k + oy, 3.5, 0, Math.PI * 2)
  g.fill()
}

function trackLength(data: TrackData): number {
  const t = new Track(data)
  return t.finishS - t.ps[t.startIdx]
}

function bars(n: number): string {
  let s = ''
  for (let i = 0; i < 5; i++) s += `<i class="${i < n ? 'on' : ''}"></i>`
  return s
}

export class Menu {
  readonly el: HTMLDivElement
  private readonly tracksEl: HTMLDivElement
  private readonly carsEl: HTMLDivElement
  private readonly editBtn: HTMLButtonElement
  private readonly raceBtn: HTMLButtonElement
  private trackId = ''
  private carId = ''

  constructor(parent: HTMLElement, private readonly act: MenuActions) {
    const el = document.createElement('div')
    el.className = 'menu'
    el.innerHTML = `
      <div class="menu-logo"><b>RALEEE</b><span class="stripes"><i></i><i></i><i></i></span></div>
      <div class="menu-panel">
        <div class="menu-modes">
          <button class="mode sel">TIME TRIAL</button>
          <button class="mode mode-champ">CHAMPIONSHIP</button>
          <button class="mode mode-roam">FREE ROAM</button>
        </div>
        <h3>STAGE</h3>
        <div class="menu-row menu-tracks"></div>
        <h3>CAR</h3>
        <div class="menu-row menu-cars"></div>
        <div class="menu-actions">
          <button class="menu-edit">EDIT</button>
          <button class="menu-race">RACE</button>
        </div>
        <p class="menu-credit">Engine sounds: <a href="https://github.com/Meenic/firing-order" target="_blank" rel="noopener">Firing Order</a> by Meenic (<a href="licences/firing-order.txt" target="_blank" rel="noopener">MIT licence</a>)</p>
      </div>
      <div class="menu-toggles">
        <button class="menu-sound" aria-label="Sound"></button>
        <button class="menu-blur" aria-label="Miniature blur"></button>
      </div>`
    parent.appendChild(el)
    this.el = el
    this.tracksEl = el.querySelector('.menu-tracks')!
    this.carsEl = el.querySelector('.menu-cars')!
    this.editBtn = el.querySelector('.menu-edit')!
    this.raceBtn = el.querySelector('.menu-race')!
    this.raceBtn.addEventListener('click', () => {
      if (act.owns(this.carId)) act.race()
    })
    el.querySelector('.mode-champ')!.addEventListener('click', () => act.championship())
    el.querySelector('.mode-roam')!.addEventListener('click', () => act.freeRoam())
    const soundBtn = el.querySelector<HTMLButtonElement>('.menu-sound')!
    const showSound = () => {
      soundBtn.textContent = settings.sound ? 'SOUND ON' : 'SOUND OFF'
      soundBtn.classList.toggle('off', !settings.sound)
    }
    showSound()
    soundBtn.addEventListener('click', () => {
      settings.sound = !settings.sound
      saveSettings()
      showSound()
      act.sound(settings.sound)
    })
    const blurBtn = el.querySelector<HTMLButtonElement>('.menu-blur')!
    const showBlur = () => {
      blurBtn.textContent = settings.miniature ? 'BLUR ON' : 'BLUR OFF'
      blurBtn.classList.toggle('off', !settings.miniature)
    }
    showBlur()
    blurBtn.addEventListener('click', () => {
      settings.miniature = !settings.miniature
      saveSettings()
      showBlur()
    })
    this.editBtn.addEventListener('click', () => {
      const t = listTracks().find((x) => x.id === this.trackId)
      act.edit(t && isPieceTrack(t.source) ? t.id : null)
    })
    // The menu scrolls sideways on touch: let it, despite the page-wide gesture block.
    el.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true })
  }

  show(trackId: string, carId: string): void {
    this.trackId = trackId
    this.carId = carId
    this.el.style.display = ''
    this.renderTracks()
    this.renderCars()
  }

  hide(): void {
    this.el.style.display = 'none'
  }

  get visible(): boolean {
    return this.el.style.display !== 'none'
  }

  private renderTracks(): void {
    const list = listTracks()
    this.tracksEl.innerHTML = ''
    const card = (t: TrackEntry) => {
      const c = document.createElement('button')
      c.className = 'card track-card' + (t.id === this.trackId ? ' sel' : '')
      const data = trackDataOf(t)
      const best = this.act.bestFor(t.id, this.carId)
      c.innerHTML =
        `<canvas></canvas><b>${escapeHtml(t.name)}</b><small>${(trackLength(data) / 1000).toFixed(1)} km${t.builtIn ? '' : ' · MINE'}</small>` +
        `<small class="best${best === null ? ' none' : ''}">${best === null ? 'NOT DRIVEN YET' : `BEST ${formatTime(best)}`}</small>`
      c.addEventListener('click', () => {
        this.trackId = t.id
        this.act.selectTrack(t.id)
        this.renderTracks()
      })
      this.tracksEl.appendChild(c)
      requestAnimationFrame(() => drawThumb(c.querySelector('canvas')!, data))
    }
    list.forEach(card)
    const add = document.createElement('button')
    add.className = 'card track-card add'
    add.innerHTML = `<span>+</span><b>NEW STAGE</b><small>track editor</small>`
    add.addEventListener('click', () => this.act.edit(null))
    this.tracksEl.appendChild(add)
    const sel = list.find((x) => x.id === this.trackId)
    this.editBtn.textContent = sel && isPieceTrack(sel.source) ? (sel.builtIn ? 'COPY & EDIT' : 'EDIT') : 'NEW STAGE'
  }

  private renderCars(): void {
    this.carsEl.innerHTML = ''
    // Every car, owned ones first: the rest can only go Free Roaming.
    const cars = [...CARS].sort((a, b) => Number(this.act.owns(b.id)) - Number(this.act.owns(a.id)))
    for (const car of cars) {
      const owned = this.act.owns(car.id)
      const c = document.createElement('button')
      c.className = 'card car-card' + (car.id === this.carId ? ' sel' : '') + (owned ? '' : ' roam-only')
      c.innerHTML = `<img class="car-pic" alt=""><b>${car.name}</b>${owned ? '' : '<em class="tag">FREE ROAM ONLY</em>'}<small>${car.blurb}</small>
        <div class="stats"><span>POWER</span>${bars(car.stats.power)}<span>GRIP</span>${bars(car.stats.grip)}<span>DRIFT</span>${bars(car.stats.drift)}</div>`
      c.addEventListener('click', () => {
        this.carId = car.id
        this.act.selectCar(car.id)
        this.renderCars()
        // Best Times are per car.
        this.renderTracks()
      })
      this.carsEl.appendChild(c)
      const img = c.querySelector('img')!
      void carThumb(car).then((url) => (img.src = url))
    }
    const owned = this.act.owns(this.carId)
    this.raceBtn.disabled = !owned
    this.raceBtn.textContent = owned ? 'RACE' : 'NOT OWNED'
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
