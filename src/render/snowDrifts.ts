/**
 * Snow banked along both road edges: a low-poly white drift that hides the edge line and the road's
 * sharp edge, with a ragged inner edge that creeps a random distance onto the tarmac (more in some
 * places, tongues of snow here and there). Built once per Stage the first time it snows there; in Free
 * Roam, per chunk of Road as it's laid, as deep as the snow will be there. A roundabout gets a lumpy cap of
 * snow over its middle, spilling raggedly past the kerb.
 * Seeded, and noise follows distance along the Road, so the same Road always gets the same drifts.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh } from 'three'
import type { Junction, Track } from '../sim/track'
import { matte } from './materials'

/** Road edge line width (m): matches trackView's EDGE_W. */
const EDGE_W = 0.35
/** Spacing of the drift's cross-sections along the Road (m): low-poly. */
const STEP = 2
/** How far the snow creeps onto the road past its edge (m): min, plus up to this much more. */
const CREEP_MIN = 0.25
const CREEP_VAR = 1.4
/** Drift crest height above the road (m), and how far out the drift runs past the edge line. */
const CREST_H = 0.18
const CREST_VAR = 0.22
const OUTER = 1.6

/** A repeatable random number in [0, 1) for an integer key (and a seed). */
function hash(seed: number, key: number): number {
  let t = (Math.imul(key, 0x9e3779b1) ^ seed) >>> 0
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b)
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35)
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296
}

/** Smooth value noise in [0, 1] over distance `s` (m): random knots every `period` metres, cosine-eased. */
function noise(seed: number, s: number, period: number): number {
  const f = s / period
  const k = Math.floor(f)
  const t = (1 - Math.cos((f - k) * Math.PI)) * 0.5
  const a = hash(seed, k)
  return a + (hash(seed, k + 1) - a) * t
}

export interface SnowDriftOptions {
  /** Only this range of samples (default: the whole Road). */
  from?: number
  to?: number
  /** Distance of sample 0 along a longer Road (Free Roam), so the drifts' noise joins up across chunks. */
  sOffset?: number
  /** How much snow at each sample, 0..1 (default 1): the drifts grow from nothing as the snow comes in. */
  amount?: (i: number) => number
  seed?: number
}

/** Snow drifts on the Road's edges, or null where there's no snow at all. */
export function buildSnowDrifts(track: Track, opts: SnowDriftOptions = {}): Mesh | null {
  const n = track.n
  const half = track.width / 2
  const seed = opts.seed ?? (Math.round(track.length * 1000) ^ n)
  const off = opts.sOffset ?? 0
  const pos: number[] = []

  const inJunction = new Uint8Array(n)
  for (const j of track.junctions) {
    const r2 = (j.reach + 1) ** 2
    for (let i = 0; i < n; i++) if ((track.px[i] - j.x) ** 2 + (track.pz[i] - j.z) ** 2 < r2) inJunction[i] = 1
  }

  /** The road edge line's outer edge: the drift shrinks onto it as the amount of snow falls to nothing. */
  const edge = half + EDGE_W
  const i0 = Math.max(0, opts.from ?? 0)
  const i1 = Math.min(track.closed ? n : n - 1, opts.to ?? n)
  for (const side of [1, -1]) {
    const sd = seed + side * 7919
    // Profile across the drift (lateral offset outward from the centreline, height above the road).
    const lat = new Float32Array(4)
    const hgt = new Float32Array(4)
    const prev = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    let have = false
    // A cross-section at the first sample past each STEP-metre mark of Road distance (and at both ends),
    // so neighbouring chunks agree on where they fall and on their noise.
    let lastMark = NaN
    for (let i = i0; i <= i1; i++) {
      const k = track.closed ? i % n : Math.min(i, n - 1)
      const sm = off + (track.closed && i >= n ? track.length : track.ps[k])
      const mark = Math.floor(sm / STEP)
      if (mark === lastMark && i < i1) continue
      lastMark = mark
      const amt = opts.amount ? Math.max(0, Math.min(1, opts.amount(k))) : 1
      if (inJunction[k] || amt < 0.02) {
        have = false
        continue
      }
      // Two scales of noise (long swells in how far the snow reaches, short ragged bites), a per-vertex
      // jitter and the odd long tongue onto the road.
      const swell = noise(sd, sm, 14)
      const bite = noise(sd + 1, sm, 3)
      const crest = noise(sd + 2, sm, 5)
      const r = (q: number) => hash(sd + 10 + q, mark)
      const tongue = r(0) < 0.07 ? 0.8 + r(1) * 1.2 : 0
      const creep = CREEP_MIN + CREEP_VAR * (0.55 * swell ** 1.4 + 0.3 * bite + 0.25 * r(2)) + tongue
      lat[0] = half - creep
      hgt[0] = 0.05
      lat[1] = half - creep * (0.25 + 0.3 * r(3))
      hgt[1] = 0.09 + 0.06 * bite
      lat[2] = half + EDGE_W + 0.25 + 0.3 * crest
      hgt[2] = CREST_H + CREST_VAR * crest
      lat[3] = half + EDGE_W + OUTER + 0.6 * swell
      hgt[3] = -0.02
      // Above a valley there is nothing for a bank to lie on: only what is on the Road.
      if (track.ground?.heightAt(track.px[k] - track.tz[k] * side * (half + 1), track.pz[k] + track.tx[k] * side * (half + 1)) != null) {
        lat[2] = lat[3] = edge
      }
      // Less snow: the drift shrinks back onto the edge line and flattens.
      if (amt < 1) for (let q = 0; q < 4; q++) {
        lat[q] = edge + (lat[q] - edge) * amt
        if (q < 3) hgt[q] *= amt
      }
      const rx = -track.tz[k] * side
      const rz = track.tx[k] * side
      const e = track.pe[k]
      const cur: number[] = []
      for (let q = 0; q < 4; q++) cur.push(track.px[k] + rx * lat[q], e + hgt[q], track.pz[k] + rz * lat[q])
      if (have) {
        for (let q = 0; q < 3; q++) {
          const a = q * 3
          const b = (q + 1) * 3
          // quad: prev[q], prev[q+1], cur[q+1], cur[q]
          pos.push(prev[a], prev[a + 1], prev[a + 2], prev[b], prev[b + 1], prev[b + 2], cur[b], cur[b + 1], cur[b + 2])
          pos.push(prev[a], prev[a + 1], prev[a + 2], cur[b], cur[b + 1], cur[b + 2], cur[a], cur[a + 1], cur[a + 2])
        }
      }
      for (let q = 0; q < 12; q++) prev[q] = cur[q]
      have = true
    }
  }
  for (const j of track.junctions) snowCap(j, seed, pos)
  if (!pos.length) return null

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  geo.computeVertexNormals()
  // Double-sided: the strips' winding differs per side; flat shading takes the normal from the
  // screen-space slope, so both sides light the same.
  const mesh = new Mesh(geo, matte({ color: '#ffffff', emissive: '#3a3e48', side: DoubleSide, roughness: 1 }))
  mesh.receiveShadow = true
  mesh.name = 'snowDrifts'
  return mesh
}

/** Snow over a roundabout's middle: rings of low-poly lumps, the last one ragged on the road round it. */
function snowCap(j: Junction, seed: number, pos: number[]): void {
  const SEG = 32
  const sd = seed ^ Math.round(j.x * 31 + j.z * 17)
  // Each ring: radius, height above the road, and how far a vertex may stray in and out, and up.
  const rings = [
    [j.rIn * 0.36, 0.95, 0.8, 0.3],
    [j.rIn * 0.7, 0.75, 0.9, 0.3],
    [j.rIn - 0.5, 0.52, 0.3, 0.12],
    [j.rIn + 0.75, 0.05, 0.6, 0],
  ]
  const at = (q: number, k: number): number[] => {
    const [r, h, dr, dh] = rings[q]
    const key = q * SEG + (k % SEG)
    const a = ((k % SEG) / SEG) * Math.PI * 2
    const rr = r + (hash(sd, key) - 0.5) * 2 * dr
    return [j.x + Math.cos(a) * rr, j.e + h + (hash(sd + 1, key) - 0.5) * 2 * dh, j.z + Math.sin(a) * rr]
  }
  for (let k = 0; k < SEG; k++) {
    pos.push(j.x, j.e + 1.05, j.z, ...at(0, k + 1), ...at(0, k))
    for (let q = 0; q < rings.length - 1; q++) {
      const [a, b, c, d] = [at(q, k), at(q, k + 1), at(q + 1, k + 1), at(q + 1, k)]
      pos.push(...a, ...b, ...c, ...a, ...c, ...d)
    }
  }
}
