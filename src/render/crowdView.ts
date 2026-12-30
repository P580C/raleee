/**
 * Crowds in a race: every person is a few boxes, and all of them are one instanced mesh, so a Stage's Crowds
 * cost one draw call. Who moves where is src/sim/crowd.ts; this poses them.
 */
import { BoxGeometry, Color, InstancedMesh, Matrix4, Vector3 } from 'three'
import { assetById, fullSettings, RECIPES } from '../assets/catalogue'
import { BODY, crowdPeople, type PersonLook } from '../assets/recipes/crowd'
import { Crowds, type CrowdCar, type Spot } from '../sim/crowd'
import type { SceneryItem, Track } from '../sim/track'
import { matte } from './materials'

const BOX = new BoxGeometry(1, 1, 1)
const PEOPLE = matte()
/** People further than this from the camera's middle keep their last pose (m). */
const POSE_RANGE = 160

const root = new Matrix4()
const part = new Matrix4()
const step = new Matrix4()
const SIZE = new Vector3()

export class CrowdView {
  readonly mesh: InstancedMesh
  readonly crowds: Crowds
  private readonly looks: PersonLook[] = []
  private t = 0

  private constructor(track: Track, items: SceneryItem[]) {
    const spots = items.map((it): Spot[] => {
      const { entry } = assetById(it.m)!
      const yaw = (it.r * Math.PI) / 180
      const c = Math.cos(yaw)
      const s = Math.sin(yaw)
      return crowdPeople(entry.seed, fullSettings(RECIPES[entry.recipe], entry.settings)).map((p) => {
        this.looks.push(p)
        return { x: it.x + p.x * c + p.z * s, z: it.z - p.x * s + p.z * c, turn: yaw + p.turn }
      })
    })
    this.crowds = new Crowds(track, spots)
    this.mesh = new InstancedMesh(BOX, PEOPLE, this.looks.length * BODY.length)
    this.mesh.castShadow = this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    const colour = new Color()
    this.looks.forEach((l, i) => BODY.forEach((b, k) => this.mesh.setColorAt(i * BODY.length + k, colour.set(l[b.part]))))
    this.pose()
  }

  /** The Crowds among a Stage's Scenery, or null when it has none. Build it once the Track has its obstacles. */
  static of(track: Track, scenery: SceneryItem[] = []): CrowdView | null {
    const items = scenery.filter((it) => assetById(it.m)?.group === 'crowds')
    return items.length ? new CrowdView(track, items) : null
  }

  /** A new run: `chance` that each Crowd is on the Road (default SPILL_CHANCE). */
  reset(chance?: number): void {
    this.crowds.reset(chance)
    this.pose()
  }

  update(dt: number, cars: readonly CrowdCar[], fx: number, fz: number): void {
    this.t += dt
    this.crowds.update(dt, cars, fx, fz)
    this.pose(fx, fz)
  }

  dispose(): void {
    this.mesh.dispose()
  }

  private pose(fx?: number, fz = 0): void {
    let changed = false
    this.crowds.people.forEach((p, i) => {
      if (fx !== undefined && (Math.abs(p.x - fx) > POSE_RANGE || Math.abs(p.z - fz) > POSE_RANGE)) return
      changed = true
      const run = Math.min(1, p.speed / 6)
      const swing = Math.sin(p.stride * 1.6) * Math.min(1, p.speed / 3)
      // Jumping up and down to cheer, bounding along when running.
      const beat = this.t * 7 + i * 1.7
      const hop = p.cheer * Math.max(0, Math.sin(beat)) * 0.35 + run * Math.abs(Math.cos(p.stride * 1.6)) * 0.3
      const size = this.looks[i].size
      root.makeRotationY(p.heading)
      root.multiply(step.makeRotationX(run * 0.3))
      root.scale(SIZE.set(size, size, size))
      root.setPosition(p.x, p.y + hop, p.z)
      BODY.forEach((b, k) => {
        const [w, h, d] = b.size
        const [x, y, z] = b.at
        part.copy(root)
        if (b.limb) {
          const left = x < 0 ? 1 : -1
          const angle = b.limb === 'leg' ? swing * left * 0.9 : -swing * left * 1.1 * (1 - p.cheer) - p.cheer * (2.7 + Math.sin(beat + left) * 0.3)
          // Swing about the top end.
          part.multiply(step.makeTranslation(x, y + h / 2, z)).multiply(step.makeRotationX(angle)).multiply(step.makeTranslation(0, -h / 2, 0))
        } else part.multiply(step.makeTranslation(x, y, z))
        part.scale(SIZE.set(w, h, d))
        this.mesh.setMatrixAt(i * BODY.length + k, part)
      })
    })
    if (changed) this.mesh.instanceMatrix.needsUpdate = true
  }
}
