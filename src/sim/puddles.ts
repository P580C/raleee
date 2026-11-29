/**
 * Puddles on a wet Road: patches of whole Voronoi cells (the same 1.6 m mosaic the Surfaces are drawn
 * with). A cell is a puddle when a slow noise read at its point is above a threshold, so puddles come in
 * ragged clusters of a few cells. Pure and deterministic: the road shader (render/roadSurface.ts) runs the
 * same hashes in GLSL, so the puddles you see are the ones that cost grip.
 */

/** Voronoi cell size (m), shared with the Surface mosaic. */
export const CELL = 1.6
/** Size of the noise that groups cells into puddles (m). */
export const PUDDLE_PATCH = 6
/** Noise above this makes a puddle (higher = fewer, smaller puddles). */
export const PUDDLE_LEVEL = 0.74
/** Offset into the noise so puddles don't line up with the dirt patches. */
export const PUDDLE_SEED = 41.3

const fract = (x: number) => x - Math.floor(x)

/** rsHash12 in the shader. */
function hash12(x: number, y: number): number {
  let a = fract(x * 0.1031)
  let b = fract(y * 0.1031)
  let c = fract(x * 0.1031)
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33)
  a += d
  b += d
  c += d
  return fract((a + b) * c)
}

/** rsHash22 in the shader (writes into h22). */
const h22 = [0, 0]
function hash22(x: number, y: number): void {
  let a = fract(x * 0.1031)
  let b = fract(y * 0.103)
  let c = fract(x * 0.0973)
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33)
  a += d
  b += d
  c += d
  // fract((p3.xx + p3.yz) * p3.zy)
  h22[0] = fract((a + b) * c)
  h22[1] = fract((a + c) * b)
}

/** rsNoise in the shader: smooth value noise. */
function noise(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  let fx = x - ix
  let fy = y - iy
  fx = fx * fx * (3 - 2 * fx)
  fy = fy * fy * (3 - 2 * fy)
  const a = hash12(ix, iy)
  const b = hash12(ix + 1, iy)
  const c = hash12(ix, iy + 1)
  const d = hash12(ix + 1, iy + 1)
  return a + (b - a) * fx + (c + (d - c) * fx - a - (b - a) * fx) * fy
}

/** Whether world point (x, z) lies in a puddle cell (on the Road or not: the caller checks that). */
export function inPuddle(x: number, z: number): boolean {
  const qx = x / CELL
  const qz = z / CELL
  const ix = Math.floor(qx)
  const iz = Math.floor(qz)
  const fx = qx - ix
  const fz = qz - iz
  let best = 8
  let px = 0
  let pz = 0
  for (let gy = -1; gy <= 1; gy++) {
    for (let gx = -1; gx <= 1; gx++) {
      hash22(ix + gx, iz + gy)
      const ox = gx + h22[0] * 0.8 + 0.1
      const oz = gy + h22[1] * 0.8 + 0.1
      const rx = ox - fx
      const rz = oz - fz
      const d = rx * rx + rz * rz
      if (d < best) {
        best = d
        px = ix + ox
        pz = iz + oz
      }
    }
  }
  // The cell's point in world space, then the slow noise there.
  return noise((px * CELL) / PUDDLE_PATCH + PUDDLE_SEED, (pz * CELL) / PUDDLE_PATCH + PUDDLE_SEED) > PUDDLE_LEVEL
}
