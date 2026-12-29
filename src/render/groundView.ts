/**
 * Shaped ground (sim/ground.ts): flat grass tops and valley floors with cut rock sides, some sloping, merged into one mesh
 * per block so far-off hills cost nothing. Rock is drawn in rough bands, each corner pushed in or out a little;
 * every wall works that out from the position alone, so neighbouring walls always meet. Snow whitens the tops
 * and rain darkens them.
 */
import { BufferAttribute, BufferGeometry, Color, DataTexture, Group, Mesh, NearestFilter, RedFormat, UnsignedByteType, type ShadowMaterial } from 'three'
import { ROCK } from '../assets/palette'
import { cellShape, DECK_EDGE, GROUND_CELL, LEVEL, siteX, siteZ, type Corner, type Ground } from '../sim/ground'
import { makeGroundSample, type Track } from '../sim/track'
import { matte } from './materials'
import { wetUniform } from './roadSurface'

/** How snowy the ground is, 0..1. */
const snowUniform = { value: 0 }
export function setGroundSnow(v: number): void {
  snowUniform.value = v
}

/** Size of the blocks drawn as one mesh each (cells). */
const BLOCK = 14
const GRASS = new Color('#86b85a')
const RED = new Color(ROCK.red.side)
const PALE = new Color(ROCK.red.top)
/** The side of the Road's slab where it runs above a valley. */
const SLAB = new Color('#8d8a90')
const SLAB_DEPTH = 0.8
/** Height of one band of rock (m), and how far its edges wander. */
const BAND = LEVEL / 2
const ROUGH = 0.55

class Builder {
  pos: number[] = []
  col: number[] = []
  /** 1 on grass (snow settles, rain darkens), 0 on rock. */
  soft: number[] = []

  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, c: Color, shade: number, soft: number): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz)
    for (let k = 0; k < 3; k++) {
      this.col.push(c.r * shade, c.g * shade, c.b * shade)
      this.soft.push(soft)
    }
  }
}

/** A cheap repeatable scatter in [0, 1) for a position (only ever used for shades, so it needn't be smooth). */
const scatter = (x: number, z: number) => {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return v - Math.floor(v)
}

export function buildGroundView(track: Track): Group | null {
  const ground = track.ground
  if (!ground) return null
  const blocks = new Map<number, Builder>()
  const g = makeGroundSample()
  const c = new Color()

  /** Where a corner sits at height y: between where it is at the heights that meet there. */
  const out = [0, 0]
  const lean = (k: Corner, y: number) => {
    let n = 1
    while (n < k.h.length - 1 && y > k.h[n]) n++
    if (k.h.length < 2) n = 0
    const m = Math.max(0, n - 1)
    const t = Math.max(0, Math.min(1, (y - k.h[m]) / (k.h[n] - k.h[m] || 1)))
    ;[out[0], out[1]] = ground.toWorld(k.x[m] + (k.x[n] - k.x[m]) * t, k.z[m] + (k.z[n] - k.z[m]) * t)
  }
  /** The same for rock, which also wanders between whole levels. */
  const rough = (k: Corner, y: number) => {
    lean(k, y)
    const [x, z] = out
    const f = Math.abs(Math.sin((y / LEVEL) * Math.PI)) * ROUGH
    out[0] = x + Math.sin(x * 1.31 + z * 0.77 + y * 2.1) * f
    out[1] = z + Math.sin(z * 1.17 - x * 0.83 + y * 1.7) * f
  }

  /** A cut side from corner A to corner B, facing right of that direction. `grass`: turf hangs over its top. */
  const wall = (b: Builder, A: Corner, B: Corner, hiA: number, hiB: number, loA: number, loB: number, grass: boolean, shade: number) => {
    let ya = hiA
    let yb = hiB
    lean(A, hiA)
    const [ax, az] = out
    lean(B, hiB)
    const [bx, bz] = out
    let pax = ax
    let paz = az
    let pbx = bx
    let pbz = bz
    const quad = (na: number, nb: number, col: Color, sh: number, soft: number, straight: boolean) => {
      na = Math.max(na, loA)
      nb = Math.max(nb, loB)
      if (straight) lean(A, na)
      else rough(A, na)
      const [nax, naz] = out
      if (straight) lean(B, nb)
      else rough(B, nb)
      const [nbx, nbz] = out
      b.tri(pax, ya, paz, nbx, nb, nbz, nax, na, naz, col, sh, soft)
      b.tri(pax, ya, paz, pbx, yb, pbz, nbx, nb, nbz, col, sh * 1.03, soft)
      ya = na
      yb = nb
      pax = nax
      paz = naz
      pbx = nbx
      pbz = nbz
    }
    if (grass) quad(hiA - 0.3 - 0.35 * scatter(ax, az), hiB - 0.3 - 0.35 * scatter(bx, bz), GRASS, shade * 0.8, 1, true)
    const lo = Math.min(loA, loB)
    // Bands at fixed heights, whatever the wall's own top and bottom.
    for (let y = Math.ceil((Math.max(ya, yb) - 0.25) / BAND) * BAND - BAND; y > lo + 0.05; y -= BAND) {
      if (y > Math.min(ya, yb) - 0.2) continue
      const n = scatter(ax + bz, y)
      quad(y, y, c.copy(RED).lerp(PALE, n * 0.3), 0.88 + 0.2 * scatter(bx, y + az), 0, false)
    }
    quad(lo - 0.05, lo - 0.05, c.copy(RED), 0.82 + 0.14 * scatter(ax, bz), 0, false)
  }

  /** Height of the unshaped ground at a world point. */
  const plain = (x: number, z: number) => {
    track.query(x, z, -1, g)
    return g.height
  }

  ground.forEach((i, j, level) => {
    const key = Math.floor(i / BLOCK) * 0x10000 + Math.floor(j / BLOCK)
    let b = blocks.get(key)
    if (!b) blocks.set(key, (b = new Builder()))
    const { pts, nb } = cellShape(i, j)
    const n = nb.length
    const y = level * LEVEL
    const xz: number[] = []
    for (let k = 0; k < n; k++) xz.push(...ground.toWorld(pts[k * 2], pts[k * 2 + 1]))
    const corners = nb.map((_, k) => ground.corner(i, j, k))
    // The flat part: corners where they sit at this cell's height.
    const top: number[] = []
    let sloped = false
    for (let k = 0; k < n; k++) {
      lean(corners[k], y)
      top.push(...out)
      if (Math.abs(out[0] - xz[k * 2]) + Math.abs(out[1] - xz[k * 2 + 1]) > 0.01) sloped = true
    }
    // Higher ground is a touch lighter, so steps read from above too.
    const shade = (1 + 0.035 * Math.max(-5, Math.min(5, level))) * (0.97 + 0.06 * scatter(i, j))
    if (sloped) {
      // It can have dents, so fan it out from the cell's own point, which always sees every corner.
      const [sx, sz] = ground.toWorld(siteX(i, j), siteZ(i, j))
      for (let k = 0; k < n; k++) {
        const m = (k + 1) % n
        b.tri(sx, y, sz, top[m * 2], y, top[m * 2 + 1], top[k * 2], y, top[k * 2 + 1], GRASS, shade, 1)
      }
    } else for (let k = 1; k < n - 1; k++) b.tri(xz[0], y, xz[1], xz[k * 2 + 2], y, xz[k * 2 + 3], xz[k * 2], y, xz[k * 2 + 1], GRASS, shade, 1)
    for (let k = 0; k < n; k++) {
      const m = (k + 1) % n
      const [ax, az, bx, bz] = [xz[k * 2], xz[k * 2 + 1], xz[m * 2], xz[m * 2 + 1]]
      const other = ground.levelOf(i + nb[k][0], j + nb[k][1])
      if (other !== null) {
        if (other < level) wall(b, corners[k], corners[m], y, y, other * LEVEL, other * LEVEL, true, shade)
        continue
      }
      // Beside unshaped ground: this cell's own side, or the bank of a valley.
      const ha = plain(ax, az)
      const hb = plain(bx, bz)
      if (ha < y - 0.02 || hb < y - 0.02) wall(b, corners[k], corners[m], y, y, Math.min(ha, y), Math.min(hb, y), true, shade)
      if (ha > y + 0.02 || hb > y + 0.02) wall(b, corners[m], corners[k], Math.max(hb, y), Math.max(ha, y), y, y, false, shade)
    }
  })

  // The Road's slab, where it crosses above lower ground.
  const slab = new Builder()
  const half = track.width / 2 + DECK_EDGE
  for (const side of [-1, 1]) {
    for (let k = 0; k < track.n - 1; k++) {
      const edge = (q: number, lat: number): [number, number] => [track.px[q] - track.tz[q] * lat * side, track.pz[q] + track.tx[q] * lat * side]
      const [x, z] = edge(k, half + 0.1)
      const h = ground.heightAt(x, z)
      if (h === null || h > track.pe[k] - 1) continue
      const [ax, az] = edge(k, half)
      const [bx, bz] = edge(k + 1, half)
      const [ya, yb] = [track.pe[k] + 0.02, track.pe[k + 1] + 0.02]
      const [p, q] = side > 0 ? [[ax, ya, az], [bx, yb, bz]] : [[bx, yb, bz], [ax, ya, az]]
      slab.tri(p[0], p[1], p[2], p[0], p[1] - SLAB_DEPTH, p[2], q[0], q[1] - SLAB_DEPTH, q[2], SLAB, 1, 0)
      slab.tri(p[0], p[1], p[2], q[0], q[1] - SLAB_DEPTH, q[2], q[0], q[1], q[2], SLAB, 1, 0)
    }
  }
  const parts = [...blocks.values()]
  if (slab.pos.length) parts.push(slab)

  const mat = groundMaterial()
  const group = new Group()
  group.name = 'ground'
  for (const b of parts) {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3))
    geo.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3))
    geo.setAttribute('soft', new BufferAttribute(new Float32Array(b.soft), 1))
    geo.computeVertexNormals()
    const m = new Mesh(geo, mat)
    m.castShadow = true
    m.receiveShadow = true
    group.add(m)
  }
  return group
}

function groundMaterial() {
  const m = matte({ vertexColors: true })
  m.customProgramCacheKey = () => 'ground'
  m.onBeforeCompile = (shader) => {
    shader.uniforms.groundWet = wetUniform
    shader.uniforms.groundSnow = snowUniform
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float soft;\nvarying float vSoft;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSoft = soft;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSoft;\nuniform float groundWet;\nuniform float groundSnow;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= 1.0 - (vSoft > 0.5 ? 0.3 : 0.18) * groundWet;
if (vSoft > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.96, 1.0), groundSnow);`,
      )
  }
  return m
}

/** Cut the shaped cells out of the flat ground that catches shadows (it hides anything lower than the Road). */
export function cutShapedGround(mat: ShadowMaterial, ground: Ground): void {
  const { w, h, i0, j0, cos, sin } = ground
  const mask = new Uint8Array(w * h)
  // Per grid square: is its cell shaped (over half), and do all 3 x 3 round it agree (0 or 255)? Most do, and
  // then a pixel there needs no search for its cell.
  ground.forEach((i, j) => (mask[(j - j0) * w + (i - i0)] = 1))
  const shaped = mask.slice()
  for (let k = w + 1; k < w * h - w - 1; k++) {
    let sum = 0
    for (let q = -1; q <= 1; q++) sum += shaped[k - w + q] + shaped[k + q] + shaped[k + w + q]
    mask[k] = sum === 0 ? 0 : sum === 9 ? 255 : shaped[k] ? 170 : 85
  }
  const tex = new DataTexture(mask, w, h, RedFormat, UnsignedByteType)
  tex.minFilter = tex.magFilter = NearestFilter
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  mat.addEventListener('dispose', () => tex.dispose())
  mat.customProgramCacheKey = () => 'ground-cut'
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.gcMask = { value: tex }
    shader.uniforms.gcBox = { value: [i0, j0, w, h] }
    shader.uniforms.gcTurn = { value: [cos, sin] }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 gcWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ngcWorld = position.xz;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 gcWorld;
uniform sampler2D gcMask;
uniform vec4 gcBox;
uniform vec2 gcTurn;
// hash, siteX and siteZ of sim/ground.ts.
float gcHash(ivec2 p, uint k) {
  uint t = (uint(p.x) * 0x9e3779b1u) ^ (uint(p.y) * 0x85ebca6bu) ^ k;
  t = (t ^ (t >> 15)) * 0xc2b2ae35u;
  t = (t ^ (t >> 13)) * 0x27d4eb2fu;
  return float(t ^ (t >> 16)) / 4294967296.0;
}`,
      )
      .replace(
        'void main() {',
        `void main() {
  vec2 gp = vec2(gcWorld.x * gcTurn.x - gcWorld.y * gcTurn.y, gcWorld.x * gcTurn.y + gcWorld.y * gcTurn.x) / ${GROUND_CELL.toFixed(1)};
  ivec2 gi = ivec2(floor(gp)) - ivec2(gcBox.xy);
  if (gi.x >= 1 && gi.y >= 1 && gi.x < int(gcBox.z) - 1 && gi.y < int(gcBox.w) - 1) {
    float here = texelFetch(gcMask, gi, 0).r;
    if (here > 0.9) discard;
    if (here > 0.1) {
    ivec2 base = ivec2(floor(gp));
    vec2 f = gp - floor(gp);
    float best = 9.0;
    ivec2 cell = ivec2(0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 o = ivec2(x, y);
      vec2 r = vec2(o) + 0.2 + 0.6 * vec2(gcHash(base + o, 1u), gcHash(base + o, 2u)) - f;
      float d = dot(r, r);
      if (d < best) { best = d; cell = gi + o; }
    }
    if (texelFetch(gcMask, cell, 0).r > 0.5) discard;
    }
  }`,
      )
  }
}
