/** Where assets that belong on the Road (gates and bridges) stand: square across it, following it. */
import { convexHull } from '../sim/obstacles'
import { makeGroundSample, type Track } from '../sim/track'
import type { Asset } from './catalogue'

/** Further from the middle of the Road than this (m), a placed gate no longer belongs to it. */
export const ON_ROAD = 14
/** Dragged this close to the start or finish line (m), a gate goes right over it. */
const TO_LINE = 5
/** Feet stand this deep in the ground (m), so none float where it slopes. */
export const FOOT = 0.5

export interface RoadSpot {
  x: number
  y: number
  z: number
  /** Turn about +y (degrees). */
  r: number
}

const g = makeGroundSample()

/**
 * The spot across the Road nearest to (x, z), facing whichever way along it is closer to `r` (degrees; NaN:
 * towards the cars coming), or null when the Road is over `reach` away. `length` is how much of the Road it
 * covers; none of that is ever on a roundabout, whose arms leave no room for legs.
 */
export function acrossRoad(track: Track, x: number, z: number, r: number, reach = Infinity, length = 0): RoadSpot | null {
  track.query(x, z, -1, g)
  if (Math.abs(g.lateral) > reach) return null
  const n = track.n
  let i = g.idx
  let t = 0
  let line = TO_LINE
  for (const at of [track.startIdx, track.finishIdx]) {
    const away = Math.abs(track.ps[at] - g.s)
    if (away < line) {
      line = away
      i = at
    }
  }
  if (line === TO_LINE) t = (g.s - track.ps[i]) / (track.ps[Math.min(i + 1, n - 1)] - track.ps[i] || 1)
  const blocked = (k: number) => track.junctions.some((j) => Math.hypot(track.px[k] - j.x, track.pz[k] - j.z) < j.reach + length / 2)
  if (blocked(i)) {
    let a = i
    let b = i
    while (a > 0 && blocked(a)) a--
    while (b < n - 1 && blocked(b)) b++
    i = blocked(a) || (!blocked(b) && b - i < i - a) ? b : a
    t = 0
  }
  const k = Math.min(i + 1, n - 1)
  const mix = (v: ArrayLike<number>) => v[i] + (v[k] - v[i]) * Math.max(0, Math.min(1, t))
  // The front faces the cars coming, unless it was turned round.
  const front = (track.headingAt(i) * 180) / Math.PI + 180
  const turned = Math.cos(((r - front) * Math.PI) / 180) < 0
  return { x: mix(track.px), y: mix(track.pe), z: mix(track.pz), r: (((front + (turned ? 180 : 0)) % 360) + 360) % 360 }
}

/** An asset fitted to the Road at a spot: its corners in the world, and its solid parts. */
export interface Fitted {
  positions: Float32Array
  solids: { pts: Float64Array; base: number; top: number }[]
}

/**
 * Bend an asset to the Road: what runs along it follows its bends and slopes, and its lowest corners (feet)
 * reach the ground under them, which is the valley floor where the Road crosses one.
 */
export function fitToRoad(track: Track, a: Pick<Asset, 'shape' | 'solids' | 'low'>, spot: RoadSpot): Fitted {
  track.query(spot.x, spot.z, -1, g)
  const s0 = g.s
  const i0 = g.idx
  // Turned round, the asset's front faces the way the cars go.
  const way = Math.cos((spot.r * Math.PI) / 180 - track.headingAt(i0)) > 0 ? -1 : 1
  const n = track.n
  const p: [number, number, number] = [0, 0, 0]
  /** The world point `across` the Road and `on` along it from the spot; its height is the Road's. */
  const at = (across: number, on: number) => {
    const s = Math.max(track.ps[0], Math.min(track.ps[n - 1], s0 - way * on))
    let i = i0
    while (i > 0 && track.ps[i] > s) i--
    while (i < n - 2 && track.ps[i + 1] < s) i++
    const t = (s - track.ps[i]) / (track.ps[i + 1] - track.ps[i] || 1)
    const mix = (v: ArrayLike<number>) => v[i] + (v[i + 1] - v[i]) * t
    const tx = mix(track.tx)
    const tz = mix(track.tz)
    const lat = (way * across) / (Math.hypot(tx, tz) || 1)
    p[0] = mix(track.px) - tz * lat
    p[1] = mix(track.pe)
    p[2] = mix(track.pz) + tx * lat
  }
  /** Ground under the last point: never the Road's own height above a valley, and never above it. */
  const floor = () => Math.min(p[1], track.ground?.heightAt(p[0], p[2]) ?? p[1])
  const isFoot = (y: number) => y < a.low + 0.01

  const from = a.shape.positions
  const positions = new Float32Array(from.length)
  for (let k = 0; k < from.length; k += 3) {
    at(from[k], from[k + 2])
    positions[k] = p[0]
    positions[k + 1] = isFoot(from[k + 1]) ? floor() - FOOT : p[1] + from[k + 1]
    positions[k + 2] = p[2]
  }
  const solids = a.solids.map((o) => {
    const xz: number[] = []
    let mx = 0
    let mz = 0
    const m = o.outline.length / 2
    for (let k = 0; k < m; k++) {
      at(o.outline[k * 2], o.outline[k * 2 + 1])
      xz.push(p[0], p[2])
      mx += o.outline[k * 2] / m
      mz += o.outline[k * 2 + 1] / m
    }
    at(mx, mz)
    return { pts: convexHull(xz), base: isFoot(o.bottom) ? floor() : p[1] + o.bottom, top: p[1] + o.top }
  })
  return { positions, solids }
}
