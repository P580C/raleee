/**
 * Crowds: every person is a few boxes, and all of them are one instanced mesh, so a Stage's Crowds cost one
 * draw call. Who moves where is src/sim/crowd.ts; this poses them. The editor shows the same people standing.
 */
import { BoxGeometry, Color, InstancedMesh, Matrix4, Vector3 } from 'three'
import { Crowds, hash, type CrowdCar } from '../sim/crowd'
import type { Track } from '../sim/track'
import { matte } from './materials'

type V3 = [number, number, number]

/** One box of a person: its size and middle (m) for an ordinary person, standing, facing +z. */
interface BodyPart {
  part: 'top' | 'legs' | 'skin' | 'hair'
  size: V3
  at: V3
  /** Limbs swing about their top end. */
  limb?: 'arm' | 'leg'
}
/** About 3.4 m tall, twice life size like the cars. */
const BODY: readonly BodyPart[] = [
  { part: 'top', size: [0.95, 1.15, 0.55], at: [0, 2.05, 0] },
  { part: 'skin', size: [0.52, 0.5, 0.5], at: [0, 2.92, 0] },
  { part: 'hair', size: [0.58, 0.2, 0.58], at: [0, 3.24, -0.02] },
  { part: 'legs', size: [0.38, 1.5, 0.42], at: [-0.25, 0.75, 0], limb: 'leg' },
  { part: 'legs', size: [0.38, 1.5, 0.42], at: [0.25, 0.75, 0], limb: 'leg' },
  { part: 'top', size: [0.26, 1.15, 0.3], at: [-0.62, 2.03, 0], limb: 'arm' },
  { part: 'top', size: [0.26, 1.15, 0.3], at: [0.62, 2.03, 0], limb: 'arm' },
]
const COLOURS = {
  top: ['#e0563f', '#f0c945', '#4d8fd0', '#f3f3ef', '#4f9a5b', '#d9799a', '#e8893a', '#3a7f7d'],
  legs: ['#3b4a66', '#33363e', '#8a6a4f', '#6d7480'],
  skin: ['#f0c8a4', '#d9a27a', '#a8714c', '#6f4a35'],
  hair: ['#3a2c26', '#6b4a3a', '#c9a25e', '#26262b', '#e0563f', '#efe9dc'],
} as const
const PARTS = ['top', 'legs', 'skin', 'hair'] as const

const BOX = new BoxGeometry(1, 1, 1)
const PEOPLE = matte()
/** People further than this from the camera's middle keep their last pose (m). */
const POSE_RANGE = 160

const root = new Matrix4()
const part = new Matrix4()
const step = new Matrix4()
const scale = new Vector3()

export class CrowdView {
  readonly mesh: InstancedMesh
  readonly crowds: Crowds
  /** Everyone's size beside an ordinary person. */
  private readonly sizes: number[] = []
  private t = 0

  private constructor(track: Track, crowd: readonly number[]) {
    this.crowds = new Crowds(track, crowd)
    const n = crowd.length >> 1
    this.mesh = new InstancedMesh(BOX, PEOPLE, n * BODY.length)
    this.mesh.castShadow = this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    const colour = new Color()
    for (let i = 0; i < n; i++) {
      // The place decides the looks, so someone painted stays the same person.
      const look = (k: number) => hash(Math.round(crowd[i * 2] * 10), Math.round(crowd[i * 2 + 1] * 10), 10 + k)
      this.sizes.push(0.88 + look(9) * 0.2)
      BODY.forEach((b, k) => {
        const from = COLOURS[b.part]
        this.mesh.setColorAt(i * BODY.length + k, colour.set(from[Math.floor(look(PARTS.indexOf(b.part)) * from.length)]))
      })
    }
    this.pose()
  }

  /** A Stage's Crowds, or null when it has none. Build it once the Track has its obstacles. */
  static of(track: Track, crowd: readonly number[] = []): CrowdView | null {
    return crowd.length ? new CrowdView(track, crowd) : null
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
      const size = this.sizes[i]
      root.makeRotationY(p.heading)
      root.multiply(step.makeRotationX(run * 0.3))
      root.scale(scale.set(size, size, size))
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
        part.scale(scale.set(w, h, d))
        this.mesh.setMatrixAt(i * BODY.length + k, part)
      })
    })
    if (changed) this.mesh.instanceMatrix.needsUpdate = true
  }
}
