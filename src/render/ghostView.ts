/**
 * The Ghost: a see-through copy of the player's car replaying the best run. It's a CarView posed from the
 * GhostReader each frame (no shadow, no collision, no effect on the sim). Its materials are its own
 * clones made translucent, so the player's car is untouched. Its lamps glow like the real car's, but it
 * casts no beams or headlight, so it never lights the road.
 */
import type { Material, Mesh } from 'three'
import type { CarDef } from '../cars'
import { GhostReader, type GhostPose, type TrialRecord } from '../sim/timeTrial'
import { CarState } from '../sim/vehicle'
import { tuning as T } from '../tuning'
import { CarView } from './carView'

const OPACITY = 0.4

export class GhostView {
  readonly view: CarView
  private reader: GhostReader | null = null
  private readonly state = new CarState()
  private readonly pose: GhostPose = { x: 0, y: 0, z: 0, heading: 0, roll: 0, pitch: 0 }
  private lastX = 0
  private lastZ = 0

  constructor(car: CarDef) {
    this.view = new CarView(car)
    this.view.root.traverse((o) => {
      const m = o as Mesh
      if (!m.isMesh) return
      m.castShadow = false
      m.receiveShadow = false
      const ghostly = (mat: Material) => {
        const c = mat.clone()
        c.transparent = true
        c.opacity = OPACITY
        return c
      }
      m.material = Array.isArray(m.material) ? m.material.map(ghostly) : ghostly(m.material)
    })
    this.view.root.visible = false
    this.state.groundY = -Infinity
  }

  /** The record to replay, or null for none (first run on a Stage with this car). */
  setRecord(rec: TrialRecord | null): void {
    this.reader = rec && rec.ghost.length ? new GhostReader(rec) : null
    this.view.root.visible = false
  }

  /** Lamp glow to match the player's car (never beams or a headlight). */
  setLightLevel(k: number): void {
    this.view.setLightLevel(k, false, false)
  }

  /** Pose the Ghost `sinceGo` seconds after GO; hidden with no record and once its run is over. */
  update(sinceGo: number): void {
    const r = this.reader
    if (!r) return
    const running = r.pose(sinceGo, this.pose)
    this.view.root.visible = running
    if (!running) return
    const s = this.state
    const p = this.pose
    s.x = p.x
    s.y = p.y
    s.z = p.z
    s.heading = p.heading
    s.groundRoll = p.roll
    s.groundPitch = p.pitch
    s.wheelH.fill(p.y)
    // Wheels roll with the distance covered.
    const d = Math.hypot(p.x - this.lastX, p.z - this.lastZ)
    if (d < 5) s.spinFront = s.spinRear = (s.spinFront + d / T.wheelRadius) % (Math.PI * 2)
    this.lastX = p.x
    this.lastZ = p.z
    this.view.update(s, s, 1)
  }

  dispose(): void {
    this.view.dispose()
  }
}
