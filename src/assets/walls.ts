/** Drawing on the upright faces of a building: planks, panels, windows. */
import type { Kit, V3 } from './kit'

/** One upright face of a building: its middle on the ground, and which way it looks (0 +z, 1 +x, 2 -z, 3 -x). */
export interface Face {
  x: number
  z: number
  side: number
}

/** A point on a face: `u` along it, `y` up, `out` from the wall. */
function on(f: Face, u: number, y: number, out: number): V3 {
  if (f.side % 2) return [f.x + (f.side === 1 ? out : -out), y, f.z + u]
  return [f.x + u, y, f.z + (f.side === 0 ? out : -out)]
}

/** A flat many-sided panel just off a wall: [u, y] corners in order. */
export function panel(kit: Kit, f: Face, corners: [number, number][], out: number, colour: string): void {
  const p = corners.map(([u, y]) => on(f, u, y, out))
  const behind = on(f, corners[0][0], corners[0][1], out - 5)
  for (let i = 1; i + 1 < p.length; i++) kit.tri(p[0], p[i], p[i + 1], behind, colour, 0)
}

/** An upright rectangle: the middle of its foot, its width and height. */
export const oblong = (u: number, y: number, w: number, h: number): [number, number][] => [[u - w / 2, y], [u + w / 2, y], [u + w / 2, y + h], [u - w / 2, y + h]]
