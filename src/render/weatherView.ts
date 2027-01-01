/**
 * How the weather looks: a dimmer sun and sky tint (via Lighting), rain streaks or snowflakes, and fog.
 *
 * Rain and snow are one instanced mesh each, drawn over the scene (no depth test: they fall between the
 * camera and the stage). Particles live in world space so they scroll past as the camera follows the car,
 * and wrap round the view in camera right/up axes, so a fixed pool covers the screen forever.
 *
 * Fog is a DOM overlay under the HUD: a radial gradient centred on the car, clear round it and 80% fog
 * colour (20% visibility) by the screen edges. It only moves by transform, so it's nearly free.
 */
import {
  type Camera,
  Color,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  type Mesh,
  type MeshStandardMaterial,
  type OrthographicCamera,
  type Scene,
  Quaternion,
  Vector3,
  BoxGeometry,
} from 'three'
import type { Track } from '../sim/track'
import type { TimeOfDay, Weather } from '../sim/weather'
import { setGroundSnow } from './groundView'
import { setRoadWet } from './roadSurface'
import { buildSnowDrifts } from './snowDrifts'
import { BACKGROUND, type Lighting } from './lighting'

interface Look {
  /** Sun (and shadow, bounce) multiplier. */
  sun: number
  /** Floor / sky colour. */
  background: string
  /** Headlight glow, 0..1. */
  lights: number
  /** Headlight beams on the road: only when it's dark or murky (rain, fog; night when it's added). */
  beams: boolean
}

const LOOKS: Record<Weather, Look> = {
  clear: { sun: 1, background: BACKGROUND, lights: 0, beams: false },
  rain: { sun: 0.55, background: '#d9dbe4', lights: 0.8, beams: true },
  snow: { sun: 0.8, background: '#e6e9f1', lights: 0.6, beams: false },
  fog: { sun: 0.65, background: '#e4e4ea', lights: 1, beams: true },
}

/** Night: a dim blue moon, little sky fill, a dark floor (per weather), headlights full on with beams. */
/**
 * Night: almost no moon or sky fill and a near-black floor, so the stage is dark unless the headlight
 * lights it. Self-glow (road lines, snow drifts) is switched off too; only the car's lamps glow.
 */
const NIGHT = { sun: 0.015, ambient: 0.015, moon: '#8fa6ff' }
const NIGHT_BACKGROUND: Record<Weather, string> = {
  clear: '#06080e',
  rain: '#05070c',
  snow: '#090c14',
  fog: '#10131b',
}
/** Meshes whose glow the car drives itself (brake and reversing lamps): left alone at night. */
const OWN_GLOW = new Set(['tail', 'reverse'])

/**
 * Fog profile: opacity at fractions of the half-screen distance from the car (one layer: 20% visibility
 * at the edges), then thickened: N layers let through (1 - opacity)^N.
 */
const FOG_PROFILE: [number, number][] = [
  [0, 0],
  [0.22, 0],
  [0.42, 0.2],
  [0.62, 0.44],
  [0.82, 0.65],
  [1, 0.8],
]
const FOG_THICKNESS = 2

interface Precip {
  count: number
  /** Fall speed (m/s) and its random spread. */
  fall: number
  fallVar: number
  /** Gusting sideways sway (m/s) on top of the wind. */
  sway: number
  /** Wind (m/s, horizontal): rain falls straight, snow is blown. Direction is random per race. */
  wind: number
}

const RAIN: Precip = { count: 420, fall: 102, fallVar: 24, sway: 0, wind: 0 }
const SNOW: Precip = { count: 1200, fall: 6.4, fallVar: 2.8, sway: 2.5, wind: 7 }
/** Extra margin round the view (m) so particles wrap off screen. */
const MARGIN = 3
/** Depth range (m) along the view direction the particles are spread through (only affects wrapping). */
const DEPTH = 30
/** At night, snow is only seen in the headlights: the flakes gather in a box this size (m) round the beams. */
const NIGHT_BOX = 15

const _m = new Matrix4()
const _q = new Quaternion()
const _s = new Vector3(1, 1, 1)
const _zero = new Vector3(0, 0, 0)
const _p = new Vector3()
const _right = new Vector3()
const _up = new Vector3()
const _proj = new Vector3()

/**
 * The headlight beams on the ground (matches CarView's beam): a flake shows when the ground point it
 * sits over on screen is inside a beam. Returns 0..1, brightest near the lamps.
 */
export class BeamMask {
  x = 0
  y = 0
  z = 0
  fx = 0
  fz = 1
  /** Beam start (m ahead of the car's centre), length, and half-width at the near and far ends. */
  constructor(
    public nose = 4,
    readonly len = 18,
    readonly halfNear = 1.2,
    readonly halfFar = 4.5,
  ) {}

  set(pos: Vector3, heading: number): void {
    this.x = pos.x
    this.y = pos.y
    this.z = pos.z
    this.fx = Math.sin(heading)
    this.fz = Math.cos(heading)
  }

  /** Light on the ground point (gx, gz), 0..1. */
  at(gx: number, gz: number): number {
    const dx = gx - this.x
    const dz = gz - this.z
    const f = dx * this.fx + dz * this.fz - this.nose
    if (f < 0 || f > this.len) return 0
    const t = f / this.len
    const lat = Math.abs(dx * this.fz - dz * this.fx)
    const half = this.halfNear + (this.halfFar - this.halfNear) * t
    if (lat > half) return 0
    const side = 1 - (lat / half) ** 2
    const near = Math.min(1, f / 1.2)
    return side * near * (1 - t) ** 0.8
  }
}

class Particles {
  readonly mesh: InstancedMesh
  private readonly pos: Float32Array
  private readonly speed: Float32Array
  private readonly phase: Float32Array
  private seeded = false
  private time = 0
  private windX = 0
  private windZ = 0

  constructor(
    private readonly kind: Precip,
    geo: BoxGeometry | IcosahedronGeometry,
    color: string,
    opacity: number,
  ) {
    const mat = new MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, fog: false })
    this.mesh = new InstancedMesh(geo, mat, kind.count)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
    this.mesh.visible = false
    this.pos = new Float32Array(kind.count * 3)
    this.speed = new Float32Array(kind.count)
    this.phase = new Float32Array(kind.count)
    for (let i = 0; i < kind.count; i++) {
      this.speed[i] = kind.fall + (Math.random() - 0.5) * 2 * kind.fallVar
      this.phase[i] = Math.random() * Math.PI * 2
    }
  }

  /** Scatter afresh, with a new wind direction. */
  reset(): void {
    this.seeded = false
    const a = Math.random() * Math.PI * 2
    this.windX = Math.cos(a) * this.kind.wind
    this.windZ = Math.sin(a) * this.kind.wind
  }

  /**
   * Move, wrap and place every particle. They wrap round the whole view, or with `mask` (night) round
   * the headlight beams only, and only the ones over a lit patch of ground are drawn, sized by the light.
   */
  update(dt: number, cam: OrthographicCamera, mask?: BeamMask): void {
    _right.setFromMatrixColumn(cam.matrixWorld, 0)
    _up.setFromMatrixColumn(cam.matrixWorld, 1)
    const cx = cam.position.x
    const cy = cam.position.y
    const cz = cam.position.z
    // Camera's forward (into the screen): the third basis column points back out.
    const bx = cam.matrixWorld.elements[8]
    const by = cam.matrixWorld.elements[9]
    const bz = cam.matrixWorld.elements[10]
    // Wrap region on screen: centre (ax, ay) relative to the camera, half extents (hw, hh).
    let ax = 0
    let ay = 0
    let hw = (cam.right - cam.left) / 2 + MARGIN
    let hh = (cam.top - cam.bottom) / 2 + MARGIN
    if (mask) {
      const mid = mask.nose + mask.len * 0.5
      const px = mask.x + mask.fx * mid - cx
      const py = mask.y - cy
      const pz = mask.z + mask.fz * mid - cz
      ax = px * _right.x + py * _right.y + pz * _right.z
      ay = px * _up.x + py * _up.y + pz * _up.z
      hw = hh = NIGHT_BOX
    }
    const P = this.pos
    const n = this.kind.count
    if (!this.seeded) {
      // Scatter over the region, some way in front of the camera.
      for (let i = 0; i < n; i++) {
        const sx = ax + (Math.random() * 2 - 1) * hw
        const sy = ay + (Math.random() * 2 - 1) * hh
        const d = 80 + Math.random() * DEPTH
        P[i * 3] = cx + _right.x * sx + _up.x * sy - bx * d
        P[i * 3 + 1] = cy + _right.y * sx + _up.y * sy - by * d
        P[i * 3 + 2] = cz + _right.z * sx + _up.z * sy - bz * d
      }
      this.seeded = true
    }
    this.time += dt
    const sway = this.kind.sway
    // Gusts: the wind swells and drops for everyone together.
    const gust = 0.7 + 0.3 * Math.sin(this.time * 0.9) + 0.15 * Math.sin(this.time * 2.3)
    const wx = this.windX * gust * dt
    const wz = this.windZ * gust * dt
    for (let i = 0; i < n; i++) {
      const k = i * 3
      let x = P[k] + wx
      let y = P[k + 1] - this.speed[i] * dt
      let z = P[k + 2] + wz
      if (sway > 0) {
        const w = Math.sin(this.time * 2.1 + this.phase[i]) * sway * dt
        x += _right.x * w
        z += _right.z * w
      }
      // Wrap round the region in screen axes.
      const dx = x - cx
      const dy = y - cy
      const dz = z - cz
      const sx = dx * _right.x + dy * _right.y + dz * _right.z - ax
      const sy = dx * _up.x + dy * _up.y + dz * _up.z - ay
      if (sx > hw) {
        x -= _right.x * 2 * hw
        y -= _right.y * 2 * hw
        z -= _right.z * 2 * hw
      } else if (sx < -hw) {
        x += _right.x * 2 * hw
        y += _right.y * 2 * hw
        z += _right.z * 2 * hw
      }
      if (sy > hh) {
        x -= _up.x * 2 * hh
        y -= _up.y * 2 * hh
        z -= _up.z * 2 * hh
      } else if (sy < -hh) {
        x += _up.x * 2 * hh
        y += _up.y * 2 * hh
        z += _up.z * 2 * hh
      }
      // Keep within the depth band (moving along the view axis doesn't move it on screen). Falling moves
      // them away from the camera; following the car up-screen brings them closer, past the near plane
      // if left alone. Wrap both ways.
      const sd = -((x - cx) * bx + (y - cy) * by + (z - cz) * bz)
      if (sd > 80 + DEPTH) {
        x += bx * DEPTH
        y += by * DEPTH
        z += bz * DEPTH
      } else if (sd < 80) {
        x -= bx * DEPTH
        y -= by * DEPTH
        z -= bz * DEPTH
      }
      P[k] = x
      P[k + 1] = y
      P[k + 2] = z
      _p.set(x, y, z)
      if (mask) {
        // The ground point this flake sits over on screen: along the view ray down to the car's height.
        const t = (mask.y - y) / -by
        const lit = mask.at(x - bx * t, z - bz * t)
        if (lit <= 0.02) {
          _m.compose(_p, _q, _zero)
        } else {
          const r = Math.sqrt(lit)
          _s.set(r, r, r)
          _m.compose(_p, _q, _s)
          _s.set(1, 1, 1)
        }
      } else _m.compose(_p, _q, _s)
      this.mesh.setMatrixAt(i, _m)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

const WEATHER_KEYS: readonly Weather[] = ['clear', 'rain', 'snow', 'fog']
const _day = new Color()
const _dark = new Color()
const _mix = new Color()
const _tint = new Color()

export class WeatherView {
  weather: Weather = 'clear'
  private readonly rain = new Particles(RAIN, new BoxGeometry(0.045, 2.6, 0.045), '#8a9cc2', 0.65)
  private readonly snow = new Particles(SNOW, new IcosahedronGeometry(0.15, 0), '#ffffff', 0.95)
  private readonly fogEl: HTMLDivElement
  private width = 1
  private height = 1
  private track: Track | null = null
  night = false
  private background = BACKGROUND
  private drifts: Mesh | null = null

  constructor(
    private readonly scene: Scene,
    private readonly parent: HTMLElement,
    private readonly lighting: Lighting,
  ) {
    scene.add(this.rain.mesh, this.snow.mesh)
    this.fogEl = document.createElement('div')
    this.fogEl.className = 'fog'
    this.fogEl.style.display = 'none'
    parent.appendChild(this.fogEl)
  }

  /** Share of each Weather being shown (one at full weight, except while Free Roam blends). */
  private weights: Record<Weather, number> = { clear: 1, rain: 0, snow: 0, fog: 0 }
  /** 0 = day .. 1 = night. */
  private nightAmt = 0

  /** Headlight strength for these Conditions (CarView.setLightLevel). */
  get lightLevel(): number {
    let day = 0
    for (const w of WEATHER_KEYS) day += this.weights[w] * LOOKS[w].lights
    return day + (1 - day) * this.nightAmt
  }

  /** Whether the headlight beams show (CarView.setLightLevel). */
  get beams(): boolean {
    let murky = 0
    for (const w of WEATHER_KEYS) if (LOOKS[w].beams) murky += this.weights[w]
    return this.night || murky > 0.5
  }

  /**
   * A new stage: drop its snow drifts (rebuilt the first time it snows there). Free Roam passes null: it
   * draws its own drifts per chunk of Road, as deep as the snow will be there.
   */
  setTrack(track: Track | null): void {
    this.track = track
    if (this.drifts) {
      this.scene.remove(this.drifts)
      this.drifts.geometry.dispose()
      this.drifts = null
    }
  }

  /** One Weather at one Time of day (Time Trial, Championship, menus). */
  set(w: Weather, time: TimeOfDay = 'day'): void {
    const weights = { clear: 0, rain: 0, snow: 0, fog: 0 } as Record<Weather, number>
    weights[w] = 1
    this.setBlend(weights, time === 'night' ? 1 : 0, true)
  }

  /**
   * A blend of Weathers (shares adding up to 1) and of day and night (`night` 0..1), as Free Roam drifts
   * between them. A single Weather at full weight looks exactly like `set`. `fresh` re-scatters the rain
   * and snow (a new race); otherwise they carry on, appearing only as their share grows from nothing.
   */
  setBlend(weights: Record<Weather, number>, night: number, fresh = false): void {
    const was = this.weights
    this.weights = { ...weights }
    this.nightAmt = night
    let dominant: Weather = 'clear'
    for (const w of WEATHER_KEYS) if (weights[w] > weights[dominant]) dominant = w
    this.weather = dominant
    this.night = night > 0.5
    setRoadWet(weights.rain)
    setGroundSnow(weights.snow)
    // Sun, floor and night: each Weather's look mixed by its share, then towards its night look.
    let sun = 0
    _day.setRGB(0, 0, 0)
    _dark.setRGB(0, 0, 0)
    for (const w of WEATHER_KEYS) {
      const k = weights[w]
      if (k <= 0) continue
      sun += k * LOOKS[w].sun
      _day.add(_mix.set(LOOKS[w].background).multiplyScalar(k))
      _dark.add(_mix.set(NIGHT_BACKGROUND[w]).multiplyScalar(k))
    }
    this.background = night <= 0 ? '#' + _day.getHexString() : night >= 1 ? '#' + _dark.getHexString() : '#' + _day.lerp(_dark, night).getHexString()
    if (night <= 0) this.lighting.setWeather(sun, this.background)
    else {
      _mix.set('#ffffff').lerp(_tint.set(NIGHT.moon), night)
      this.lighting.setWeather(sun * (1 + (NIGHT.sun - 1) * night), this.background, 1 + (NIGHT.ambient - 1) * night, '#' + _mix.getHexString())
    }
    // Light HUD text on a dark night.
    this.parent.classList.toggle('night', this.night)
    if (weights.snow > 0.5 && !this.drifts && this.track) {
      this.drifts = buildSnowDrifts(this.track)
      if (this.drifts) {
        this.lighting.prepareObject(this.drifts)
        this.scene.add(this.drifts)
      }
    }
    if (this.drifts) this.drifts.visible = weights.snow > 0.5
    this.setSelfGlow(this.night)
    // Rain and snow: as many particles as their share.
    for (const [p, w, before, kind] of [
      [this.rain, weights.rain, was.rain, RAIN],
      [this.snow, weights.snow, was.snow, SNOW],
    ] as const) {
      p.mesh.visible = w > 0.02
      p.mesh.count = Math.max(1, Math.round(kind.count * Math.min(1, w)))
      // Scatter afresh for a new race, or when it starts raining / snowing.
      if (fresh || (w > 0.02 && before <= 0.02)) p.reset()
    }
    this.fogEl.style.display = weights.fog > 0.02 ? 'block' : 'none'
    this.styleFog()
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    this.styleFog()
  }

  /**
   * Self-lit (emissive) materials at night: off, so only lit things show, unless the material names its
   * own night glow in `userData.nightEmissive` (the road lines keep a faint neutral glow). Each
   * material's daytime glow is remembered the first time it's seen and restored by day.
   */
  private setSelfGlow(night: boolean): void {
    this.scene.traverse((o) => {
      if (OWN_GLOW.has(o.name)) return
      const mat = (o as Mesh).material
      if (!mat) return
      for (const m of Array.isArray(mat) ? mat : [mat]) {
        const e = m as MeshStandardMaterial
        if (e.emissiveIntensity === undefined || !e.emissive) continue
        e.userData.dayEmissive ??= e.emissiveIntensity
        e.userData.dayEmissiveColor ??= e.emissive.getHex()
        const nightGlow = e.userData.nightEmissive as string | undefined
        if (night && nightGlow) {
          e.emissive.set(nightGlow)
          e.emissiveIntensity = 1
        } else {
          e.emissive.setHex(e.userData.dayEmissiveColor)
          e.emissiveIntensity = night ? 0 : e.userData.dayEmissive
        }
      }
    })
  }

  /** Where the headlight beams fall (from CarView): at night, snow is only seen in them. */
  readonly beamMask = new BeamMask()

  /** Per frame, after the camera moved. `focus` is the car (fog clears round it), `heading` its yaw. */
  update(dt: number, cam: OrthographicCamera, focus: Vector3, heading: number): void {
    this.beamMask.set(focus, heading)
    const mask = this.night ? this.beamMask : undefined
    if (this.weights.rain > 0.02) this.rain.update(dt, cam, mask)
    if (this.weights.snow > 0.02) this.snow.update(dt, cam, mask)
    if (this.weights.fog > 0.02) this.moveFog(cam, focus)
  }

  /** The fog layer is 4x the screen, centred on the car; its gradient reaches the edge colour one half-screen out. */
  private styleFog(): void {
    const amount = this.weights.fog
    if (amount <= 0.02) return
    // getHex gives the sRGB colour CSS wants; c.r, c.g and c.b are linear, which came out too dark.
    const hex = new Color(this.background).getHex()
    const rgb = `${hex >> 16},${(hex >> 8) & 255},${hex & 255}`
    const s = this.fogEl.style
    s.width = `${this.width * 4}px`
    s.height = `${this.height * 4}px`
    // Thinner while fog is only part of the blend (Free Roam).
    const stops = FOG_PROFILE.map(([r, a]) => `rgba(${rgb},${((1 - (1 - a) ** FOG_THICKNESS) * Math.min(1, amount)).toFixed(3)}) ${r * 100}%`)
    s.background = `radial-gradient(ellipse ${this.width * 0.5}px ${this.height * 0.5}px at 50% 50%, ${stops.join(', ')})`
  }

  private moveFog(cam: Camera, focus: Vector3): void {
    _proj.copy(focus).project(cam)
    const x = (_proj.x * 0.5 + 0.5) * this.width - this.width * 2
    const y = (-_proj.y * 0.5 + 0.5) * this.height - this.height * 2
    this.fogEl.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`
  }
}
