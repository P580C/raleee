/**
 * AUTO SCENERY: rocks and trees planted along the Road, for Free Roam and any Stage that hasn't turned it
 * off. Small groups on both sides, some close to the Road and some further out, suited to the Surface:
 * dead trees and red rocks by sand, green trees and grey rocks by tarmac and dirt.
 */
import type { Track } from '../sim/track'
import { assetById } from './catalogue'
import { seeded } from './kit'

export interface Planted {
  id: string
  x: number
  z: number
  /** Turn about +y (radians). */
  yaw: number
}

/** What a group is made of, and how often it is picked. */
interface Mix {
  weight: number
  ids: string[]
  /** Most in a group. */
  most: number
}
const GREEN: Mix[] = [
  { weight: 5, ids: ['pine-tall', 'pine-small', 'pine-small'], most: 4 },
  { weight: 2.5, ids: ['tree-round'], most: 3 },
  { weight: 1.5, ids: ['boulder-grey', 'rocks-grey'], most: 1 },
  { weight: 0.5, ids: ['stack-grey'], most: 1 },
]
const SANDY: Mix[] = [
  { weight: 3, ids: ['tree-dead'], most: 2 },
  { weight: 4, ids: ['boulder-red', 'rocks-red'], most: 2 },
  { weight: 1.2, ids: ['stack-red'], most: 1 },
]

/** Clear ground between the Road's edge and anything planted (m). */
export const PLANT_GAP = 3
/** Furthest a group stands from the Road's edge (m): inside the ground a car can reach. */
const PLANT_REACH = 32
/** Distance between groups on each side of the Road (m). */
const SPACING = 22

function pick(mixes: Mix[], r: number): Mix {
  let left = r * mixes.reduce((n, m) => n + m.weight, 0)
  return mixes.find((m) => (left -= m.weight) < 0) ?? mixes[0]
}

/**
 * Plant along `track`, clear of its Road, of `road` (the rest of the Road, when `track` is one stretch of
 * it) and of what is already `placed`. The same track and seed always plant the same way.
 */
export function plant(track: Track, o: { seed?: number; road?: Track; placed?: { x: number; z: number; r: number }[] } = {}): Planted[] {
  const rand = seeded(42 + (o.seed ?? 0) * 7919)
  const half = track.width / 2
  const roads = o.road ? [track, o.road] : [track]
  const taken = [...(o.placed ?? [])]
  const out: Planted[] = []

  const clear = (x: number, z: number, r: number): boolean => {
    for (const p of taken) if (Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.85) return false
    const keep = (half + PLANT_GAP + r) ** 2
    for (const t of roads) {
      for (let i = 0; i < t.n; i += 2) if ((t.px[i] - x) ** 2 + (t.pz[i] - z) ** 2 < keep) return false
      for (const j of t.junctions) if (Math.hypot(j.x - x, j.z - z) < j.reach + PLANT_GAP + r) return false
    }
    return true
  }

  let i = 0
  for (let s = SPACING / 2; s < track.length; s += SPACING / 2) {
    while (i < track.n - 1 && track.ps[i] < s) i++
    const side = Math.round(s / (SPACING / 2)) % 2 ? 1 : -1
    // More groups near the Road than far from it.
    const lat = side * (half + PLANT_GAP + 2 + rand() ** 1.6 * PLANT_REACH)
    const gx = track.px[i] - track.tz[i] * lat
    const gz = track.pz[i] + track.tx[i] * lat
    const mix = pick(track.ws[i] > 0.5 ? SANDY : GREEN, rand())
    const count = 1 + Math.floor(rand() * mix.most)
    for (let k = 0; k < count; k++) {
      const id = mix.ids[Math.floor(rand() * mix.ids.length)]
      const r = assetById(id)!.radius
      const a = rand() * Math.PI * 2
      const away = k === 0 ? 0 : r * 2 + rand() * 3
      const yaw = rand() * Math.PI * 2
      const x = gx + Math.sin(a) * away
      const z = gz + Math.cos(a) * away
      if (!clear(x, z, r)) continue
      taken.push({ x, z, r })
      out.push({ id, x, z, yaw })
    }
  }
  return out
}
