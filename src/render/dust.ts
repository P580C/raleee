/**
 * Dust kicked up by the driven tyres on loose ground (dirt, sand, Off-road). Low-poly puffs in one
 * instanced mesh, recycled from a fixed pool (oldest first). Puffs are opaque and flat-shaded like the
 * world: they swell, drift back and up, then shrink away instead of fading, so there's no transparency
 * sorting or overdraw. Purely visual: driven by the sim's per-wheel `dust` amounts. No allocation per frame.
 *
 * The same pool throws water spray off the tyres on a wet Road (the sim's per-wheel `spray`): small pale
 * droplets flung back and up that fall under gravity instead of hanging, and die quickly.
 */
import { Color, DynamicDrawUsage, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three'
import type { CarState } from '../sim/vehicle'
import { tuning as T } from '../tuning'
import { matte } from './materials'

const MAX = 256
/** Puffs per second from one wheel at full dust. */
const RATE = 34
/** Lifetime range (s). */
const LIFE_MIN = 0.55
const LIFE_MAX = 1.3
/** Full-grown puff radius range (m). */
const SIZE_MIN = 0.8
const SIZE_MAX = 1.5
/** Velocity damping per second (air drag on the dust). */
const DRAG = 2.6
/** Upward drift (m/s²): dust hangs and rises a little. */
const LIFT = 0.8

const DIRT_DUST = new Color('#e0c49c')
const SAND_DUST = new Color('#f2e2bc')
const GRASS_DUST = new Color('#c9c597')
const SMOKE = new Color('#8d8f96')
const SPRAY = new Color('#e4ecf2')

/** Spray: puffs per second from one wheel at full spray, lifetime (s), size (m), fall (m/s²). */
const SPRAY_RATE = 60
const SPRAY_LIFE_MIN = 0.25
const SPRAY_LIFE_MAX = 0.55
const SPRAY_SIZE_MIN = 0.3
const SPRAY_SIZE_MAX = 0.7
const SPRAY_FALL = -14

const UP = new Vector3(0, 1, 0)
const ZERO = new Matrix4().makeScale(0, 0, 0)

export class Dust {
  readonly mesh: InstancedMesh
  private readonly px = new Float32Array(MAX)
  private readonly py = new Float32Array(MAX)
  private readonly pz = new Float32Array(MAX)
  private readonly vx = new Float32Array(MAX)
  private readonly vy = new Float32Array(MAX)
  private readonly vz = new Float32Array(MAX)
  private readonly age = new Float32Array(MAX)
  private readonly life = new Float32Array(MAX)
  private readonly size = new Float32Array(MAX)
  private readonly spin = new Float32Array(MAX)
  /** Vertical acceleration per puff (dust rises a little, spray falls). */
  private readonly lift = new Float32Array(MAX)
  private readonly carry = new Float32Array(4)
  private readonly sprayCarry = new Float32Array(4)
  private head = 0
  private alive = 0
  private readonly m = new Matrix4()
  private readonly q = new Quaternion()
  private readonly p = new Vector3()
  private readonly s = new Vector3()
  private readonly c = new Color()

  constructor() {
    const geo = new IcosahedronGeometry(1, 0)
    this.mesh = new InstancedMesh(geo, matte({ roughness: 1 }), MAX)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.castShadow = false
    this.mesh.receiveShadow = true
    for (let i = 0; i < MAX; i++) {
      this.mesh.setMatrixAt(i, ZERO)
      this.mesh.setColorAt(i, DIRT_DUST)
      this.life[i] = 1
      this.age[i] = 1
    }
    this.mesh.instanceColor!.setUsage(DynamicDrawUsage)
    this.mesh.visible = false
  }

  clear(): void {
    for (let i = 0; i < MAX; i++) {
      this.age[i] = this.life[i]
      this.mesh.setMatrixAt(i, ZERO)
    }
    this.carry.fill(0)
    this.sprayCarry.fill(0)
    this.alive = 0
    this.mesh.instanceMatrix.needsUpdate = true
    this.mesh.visible = false
  }

  /**
   * Call once per frame: spawn from each wheel's ground point (render-interpolated) by the sim's dust
   * amounts, then move and resize every live puff.
   */
  update(dt: number, ground: Vector3[], car: CarState): void {
    const fx = Math.sin(car.heading)
    const fz = Math.cos(car.heading)
    const rate = RATE * T.dustAmount
    let spawned = false
    for (let w = 0; w < 4; w++) {
      const d = car.dust[w]
      if (d <= 0.02 || rate <= 0) {
        this.carry[w] = 0
        continue
      }
      this.carry[w] += d * rate * dt
      while (this.carry[w] >= 1) {
        this.carry[w] -= 1
        this.spawn(ground[w], car, fx, fz, d, car.wheelGrass[w], car.wheelSand[w], w & 1 ? 1 : -1)
        spawned = true
      }
    }
    const sprayRate = SPRAY_RATE * T.sprayAmount
    for (let w = 0; w < 4; w++) {
      const d = car.spray[w]
      if (d <= 0.02 || sprayRate <= 0) {
        this.sprayCarry[w] = 0
        continue
      }
      this.sprayCarry[w] += d * sprayRate * dt
      while (this.sprayCarry[w] >= 1) {
        this.sprayCarry[w] -= 1
        this.spawnSpray(ground[w], car, fx, fz, d, w & 1 ? 1 : -1)
        spawned = true
      }
    }
    if (!spawned && this.alive === 0) return

    const damp = Math.exp(-DRAG * dt)
    let alive = 0
    for (let i = 0; i < MAX; i++) {
      if (this.age[i] >= this.life[i]) continue
      this.age[i] += dt
      if (this.age[i] >= this.life[i]) {
        this.mesh.setMatrixAt(i, ZERO)
        continue
      }
      alive++
      this.vx[i] *= damp
      this.vz[i] *= damp
      this.vy[i] = this.vy[i] * damp + this.lift[i] * dt
      this.px[i] += this.vx[i] * dt
      this.py[i] += this.vy[i] * dt
      this.pz[i] += this.vz[i] * dt
      const t = this.age[i] / this.life[i]
      // Pop in quickly, keep swelling, shrink away at the end.
      const grow = Math.min(1, t / 0.12)
      const r = this.size[i] * grow * (0.55 + 0.6 * t) * (1 - t * t * t)
      this.p.set(this.px[i], this.py[i], this.pz[i])
      this.q.setFromAxisAngle(UP, this.spin[i] + t * 1.5)
      this.s.set(r, r * 0.8, r)
      this.m.compose(this.p, this.q, this.s)
      this.mesh.setMatrixAt(i, this.m)
    }
    this.alive = alive
    this.mesh.instanceMatrix.needsUpdate = true
    this.mesh.visible = alive > 0
  }

  /** Grey smoke from an overheating engine: puffs at (x, y, z) carried a little with the car. */
  smoke(x: number, y: number, z: number, vx: number, vz: number, dt: number, rate = 14): void {
    this.smokeCarry += rate * dt
    while (this.smokeCarry >= 1) {
      this.smokeCarry -= 1
      const i = this.head
      this.head = (this.head + 1) % MAX
      this.px[i] = x + (Math.random() - 0.5) * 0.6
      this.py[i] = y
      this.pz[i] = z + (Math.random() - 0.5) * 0.6
      this.vx[i] = vx * 0.5 + (Math.random() - 0.5)
      this.vy[i] = 1.5 + Math.random()
      this.vz[i] = vz * 0.5 + (Math.random() - 0.5)
      this.lift[i] = LIFT
      this.age[i] = 0
      this.life[i] = 0.9 + Math.random() * 0.6
      this.size[i] = 0.5 + Math.random() * 0.4
      this.spin[i] = Math.random() * Math.PI * 2
      this.mesh.setColorAt(i, SMOKE)
      this.mesh.instanceColor!.needsUpdate = true
      this.alive++
      this.mesh.visible = true
    }
  }
  private smokeCarry = 0

  private spawn(at: Vector3, car: CarState, fx: number, fz: number, d: number, grass: number, sand: number, side: number): void {
    const i = this.head
    this.head = (this.head + 1) % MAX
    // Thrown back off the tyre and a little outward, carried partly along with the car.
    const kick = 2 + 4 * d
    const out = (0.3 + Math.random() * 1.2) * side
    const jitter = () => (Math.random() - 0.5) * 2.4
    this.px[i] = at.x + jitter() * 0.3
    this.py[i] = at.y + 0.15
    this.pz[i] = at.z + jitter() * 0.3
    this.vx[i] = car.vx * 0.3 - fx * kick - fz * out + jitter()
    this.vz[i] = car.vz * 0.3 - fz * kick + fx * out + jitter()
    this.vy[i] = 0.8 + Math.random() * 1.6 * d
    this.lift[i] = LIFT
    this.age[i] = 0
    this.life[i] = LIFE_MIN + Math.random() * (LIFE_MAX - LIFE_MIN)
    this.size[i] = (SIZE_MIN + Math.random() * (SIZE_MAX - SIZE_MIN)) * (0.6 + 0.4 * d)
    this.spin[i] = Math.random() * Math.PI * 2
    this.c.copy(DIRT_DUST).lerp(SAND_DUST, sand).lerp(GRASS_DUST, grass)
    this.mesh.setColorAt(i, this.c)
    this.mesh.instanceColor!.needsUpdate = true
  }

  /** One droplet of spray: flung back off the tyre with the car's speed, up and a little outward. */
  private spawnSpray(at: Vector3, car: CarState, fx: number, fz: number, d: number, side: number): void {
    const i = this.head
    this.head = (this.head + 1) % MAX
    const jitter = () => (Math.random() - 0.5) * 2
    const kick = 1 + 3 * d
    const out = (0.4 + Math.random() * 1.8) * side
    this.px[i] = at.x + jitter() * 0.25
    this.py[i] = at.y + 0.1
    this.pz[i] = at.z + jitter() * 0.25
    // Mostly carried along with the car (it leaves a rooster tail behind), plus the throw off the tread.
    this.vx[i] = car.vx * 0.55 - fx * kick - fz * out + jitter()
    this.vz[i] = car.vz * 0.55 - fz * kick + fx * out + jitter()
    this.vy[i] = 2 + Math.random() * 3 * d
    this.lift[i] = SPRAY_FALL
    this.age[i] = 0
    this.life[i] = SPRAY_LIFE_MIN + Math.random() * (SPRAY_LIFE_MAX - SPRAY_LIFE_MIN)
    this.size[i] = (SPRAY_SIZE_MIN + Math.random() * (SPRAY_SIZE_MAX - SPRAY_SIZE_MIN)) * (0.6 + 0.4 * d)
    this.spin[i] = Math.random() * Math.PI * 2
    this.mesh.setColorAt(i, SPRAY)
    this.mesh.instanceColor!.needsUpdate = true
  }
}
