/** Where assets that belong on the Road (gates) stand: square across it, at its height. */
import { makeGroundSample, type Track } from '../sim/track'

/** Further from the middle of the Road than this (m), a placed gate no longer belongs to it. */
export const ON_ROAD = 14
/** Dragged this close to the start or finish line (m), a gate goes right over it. */
const TO_LINE = 5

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
 * towards the cars coming), or null when the Road is over `reach` away. Never on a roundabout, whose arms leave no room for legs.
 */
export function acrossRoad(track: Track, x: number, z: number, r: number, reach = Infinity): RoadSpot | null {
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
  const blocked = (k: number) => track.junctions.some((j) => Math.hypot(track.px[k] - j.x, track.pz[k] - j.z) < j.reach)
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
