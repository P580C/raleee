/**
 * Draws a Stage's swarm generators: one instanced mesh per part (hub, drum, hatch, thighs, ...), so any number
 * of them costs the same few draw calls. Where they are is src/sim/swarmGenerator.ts; the parts and how they
 * join are src/assets/recipes/swarmGenerator.ts.
 */
import { DynamicDrawUsage, Euler, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three'
import { fullSettings, RECIPES, type PlaceableAsset } from '../assets/catalogue'
import { buildPart, CROUCH, NECK_HEIGHT, ON_DRUM, PART_COUNT, PARTS, placeParts, WHEEL, type Part, type Place, type Stance } from '../assets/recipes/swarmGenerator'
import { POSE, poseAt, type SwarmGenerators } from '../sim/swarmGenerator'
import { assetGeometry, MACHINE_MATERIAL } from './assetMesh'

/** Machines further than this from the car aren't drawn (m). */
const RANGE = 170

const pose = new Float32Array(POSE.size)
const stance = { feet: new Float32Array(4), crouch: 0, steer: 0, spin: 0, hatch: 0 } satisfies Stance
const root = new Matrix4()
const neck = new Matrix4()
const m = new Matrix4()
const q = new Quaternion()
const e = new Euler(0, 0, 0, 'YXZ')
const at = new Vector3()
const size = new Vector3()

export class SwarmGeneratorView {
  readonly meshes: InstancedMesh[]
  private readonly byPart: Record<Part, InstancedMesh>
  private readonly height: number
  /** The machine being posed, and how many are drawn. */
  private slot = 0

  constructor(asset: PlaceableAsset, readonly swarm: SwarmGenerators) {
    const s = fullSettings(RECIPES[asset.entry.recipe], asset.entry.settings)
    this.height = s.height as number
    const n = swarm.patrols.length
    this.byPart = Object.fromEntries(
      PARTS.map((part) => {
        const mesh = new InstancedMesh(assetGeometry({ shape: buildPart(part, asset.entry.seed, s) }), MACHINE_MATERIAL, n * PART_COUNT[part])
        mesh.instanceMatrix.setUsage(DynamicDrawUsage)
        mesh.castShadow = mesh.receiveShadow = true
        mesh.frustumCulled = false
        return [part, mesh]
      }),
    ) as unknown as Record<Part, InstancedMesh>
    this.meshes = PARTS.map((p) => this.byPart[p])
    this.update(0)
  }

  /** A new run: every machine back where it was placed. */
  reset(): void {
    this.swarm.reset()
    this.update(0)
  }

  /** Pose the machines as they were `ago` seconds before the sim's latest step; only those near (fx, fz) if given. */
  update(ago: number, fx?: number, fz = 0): void {
    const { patrols } = this.swarm
    const t = Math.max(0, this.swarm.t - ago)
    this.slot = 0
    for (let i = 0; i < patrols.length; i++) {
      const p = patrols[i]
      poseAt(p, t, pose)
      if (fx !== undefined && (Math.abs(pose[POSE.x] - fx) > RANGE || Math.abs(pose[POSE.z] - fz) > RANGE)) continue
      const y = pose[POSE.y]
      root.makeRotationY(pose[POSE.travel] + p.facing).setPosition(pose[POSE.x], y, pose[POSE.z])
      for (let k = 0; k < 4; k++) stance.feet[k] = pose[POSE.foot + k] - y
      stance.crouch = pose[POSE.crouch]
      stance.steer = -p.facing
      stance.spin = pose[POSE.rolled] / WHEEL
      stance.hatch = pose[POSE.hatch]
      // The drum leans on its neck the way it is going, and idles a little.
      const idle = Math.sin(t * 2.1 + i) * 0.008
      const c = Math.cos(p.facing)
      const s = Math.sin(p.facing)
      const f = pose[POSE.leanF] + idle
      const r = pose[POSE.leanR]
      neck.makeRotationFromEuler(e.set(f * c - r * s, 0, -r * c - f * s)).setPosition(0, NECK_HEIGHT - stance.crouch * CROUCH + Math.sin(t * 2.7 + i) * 0.02, 0)
      neck.premultiply(root)
      placeParts(stance, this.height, this.place)
      this.slot++
    }
    for (const mesh of this.meshes) {
      mesh.visible = this.slot > 0
      mesh.count = (this.slot * mesh.instanceMatrix.count) / patrols.length
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  private readonly place: Place = (part, k, x, y, z, yaw, pitch, long) => {
    m.compose(at.set(x, y, z), q.setFromEuler(e.set(-pitch, yaw, 0)), size.set(1, 1, long))
    m.premultiply(ON_DRUM.has(part) ? neck : root)
    this.byPart[part].setMatrixAt(this.slot * PART_COUNT[part] + k, m)
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.dispose()
  }
}
