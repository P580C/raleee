/**
 * Marshals: a small dark silhouette at the roadside about 100 m before each Crashed car, waving a yellow
 * flag as a warning (no rules attach to it). Built from a few boxes; one per Crashed car.
 */
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, type Scene, SphereGeometry } from 'three'
import type { RoundRun } from '../sim/championship'
import type { Track } from '../sim/track'
import { matte } from './materials'

/** How far before the Crashed car the Marshal stands (m along the Road). */
const WARN_AHEAD = 100

const FIGURE = matte({ color: '#2c2d33', roughness: 1 })
// Unlit so the flag reads even at night.
const FLAG = new MeshBasicMaterial({ color: '#ffd21f' })
const BODY = new BoxGeometry(0.55, 1.1, 0.35)
const LEGS = new BoxGeometry(0.45, 0.8, 0.3)
const HEAD = new SphereGeometry(0.22, 8, 6)
const POLE = new BoxGeometry(0.05, 1.3, 0.05)
const CLOTH = new BoxGeometry(0.75, 0.5, 0.03)

function marshal(): { root: Group; arm: Group } {
  const root = new Group()
  const legs = new Mesh(LEGS, FIGURE)
  legs.position.y = 0.4
  const body = new Mesh(BODY, FIGURE)
  body.position.y = 1.35
  const head = new Mesh(HEAD, FIGURE)
  head.position.y = 2.1
  const arm = new Group()
  arm.position.set(0.3, 1.8, 0)
  const pole = new Mesh(POLE, FIGURE)
  pole.position.y = 0.65
  const cloth = new Mesh(CLOTH, FLAG)
  cloth.position.set(0.4, 1.05, 0)
  arm.add(pole, cloth)
  root.add(legs, body, head, arm)
  root.scale.setScalar(1.6)
  return { root, arm }
}

export class Marshals {
  private readonly placed = new Map<string, { root: Group; arm: Group }>()
  private t = 0

  constructor(private readonly scene: Scene) {}

  /** Put a Marshal before every Crashed car (once each), and wave the flags. */
  update(run: RoundRun, track: Track, dt: number): void {
    this.t += dt
    for (const e of run.crashed()) {
      if (this.placed.has(e.id) || e.gone) continue
      const m = marshal()
      const i = Math.max(0, e.state.trackIdx - WARN_AHEAD)
      // Stand off the edge on the side away from the crashed car.
      const side = e.state.lateral > 0 ? -1 : 1
      const off = side * (track.width / 2 + 2.5)
      m.root.position.set(track.px[i] - track.tz[i] * off, track.pe[i], track.pz[i] + track.tx[i] * off)
      m.root.rotation.y = track.headingAt(i) + Math.PI
      this.scene.add(m.root)
      this.placed.set(e.id, m)
    }
    let k = 0
    for (const m of this.placed.values()) m.arm.rotation.z = Math.sin(this.t * 7 + k++) * 0.6
  }

  clear(): void {
    for (const m of this.placed.values()) this.scene.remove(m.root)
    this.placed.clear()
  }
}
