/**
 * The Competitors' cars in a Championship Round: one CarView each, in the Championship's Class car
 * recoloured to their livery. Only cars on the Road near the camera are shown (and updated), so ten
 * cars cost little more than one. Their lamps follow the same Weather and night rules as the player's
 * car, without the player's real headlight.
 */
import type { Mesh, MeshStandardMaterial, Object3D, Scene } from 'three'
import type { CarDef } from '../cars'
import type { Entrant, RoundRun } from '../sim/championship'
import { CarView } from './carView'

/** Shown within this distance of the camera's focus (m). */
const VIEW_RANGE = 140

export class CompetitorViews {
  private readonly views = new Map<string, CarView>()

  constructor(
    private readonly scene: Scene,
    private readonly prepare: (o: Object3D) => void,
  ) {}

  /** Build a view for every Competitor in the Round (dropping any from the last one). */
  setRound(run: RoundRun, car: CarDef, lightLevel: number, beams: boolean): void {
    this.clear()
    for (const e of run.entrants) {
      if (e.isPlayer) continue
      const v = new CarView(car)
      if (e.livery) recolour(v, e.livery)
      v.setLightLevel(lightLevel, beams, false)
      v.root.visible = false
      this.prepare(v.root)
      this.scene.add(v.root)
      this.views.set(e.id, v)
    }
  }

  /** Pose the cars near (fx, fz) for this frame. */
  update(run: RoundRun, alpha: number, fx: number, fz: number): void {
    for (const e of run.entrants) {
      const v = this.views.get(e.id)
      if (!v) continue
      const show = isOnRoad(e) && Math.abs(e.state.x - fx) < VIEW_RANGE && Math.abs(e.state.z - fz) < VIEW_RANGE
      v.root.visible = show
      if (!show) continue
      const c = e.condition
      v.damageBody = c.damage.body
      v.punctureCorner = c.punctureCorner
      v.lightsOut = c.has('lights')
      v.update(e.prev, e.state, e.run.state === 'crashed' ? 1 : alpha)
    }
  }

  clear(): void {
    for (const v of this.views.values()) {
      this.scene.remove(v.root)
      v.dispose()
    }
    this.views.clear()
  }
}

/** Is its car out on the Stage (driving, or Crashed and still there)? */
export function isOnRoad(e: Entrant): boolean {
  if (e.gone) return false
  return e.run.state === 'running' || e.run.state === 'crashed'
}

/** Paint the body panels in the livery colour (its own material, so other cars keep theirs). */
function recolour(v: CarView, colour: string): void {
  v.root.traverse((o) => {
    const m = o as Mesh
    if (!m.isMesh || m.name !== 'body') return
    const mat = (m.material as MeshStandardMaterial).clone()
    mat.color.set(colour)
    m.material = mat
  })
}
