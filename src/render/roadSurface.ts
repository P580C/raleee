/**
 * The Road's material: flat-shaded matte, with the Surface drawn as a Voronoi mosaic in world space.
 *
 * Road vertices carry a `surf` attribute: the (visual) tarmac, dirt and sand weights at that point, and a
 * flag: w = 1 takes the colour from the mosaic, 0 keeps the vertex colour (chequers), -1 is grass (a
 * roundabout's middle), which keeps its colour but darkens in the rain. Each Voronoi cell gets a random threshold and takes one whole Surface: where
 * the weights cross over, cells flip one by one, so a change of Surface is a ragged edge of cells
 * instead of a smooth fade. The weights are read at the cell's centre (extrapolated from their
 * screen-space gradient; they change linearly along the Road), so a cell never splits in two.
 * Dirt cells are also grouped into slightly darker and lighter patches by a slow noise over the cells.
 *
 * In the rain (setRoadWet) the Road darkens and puddles appear: whole cells picked by the same hashes as
 * sim/puddles.ts (which takes the grip away), drawn as glossy sky-coloured water.
 */
import { Color, type MeshStandardMaterial } from 'three'
import { CELL, PUDDLE_LEVEL, PUDDLE_PATCH, PUDDLE_SEED } from '../sim/puddles'
import { matte } from './materials'

/** How wet every Road is, 0..1 (shared by all Road materials). */
export const wetUniform = { value: 0 }
export function setRoadWet(v: number): void {
  wetUniform.value = v
}
/** Size of the darker / lighter dirt patches (m). */
const PATCH = 7

const glslColor = (c: Color) => `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`

export function roadSurfaceMaterial(colors: { tarmac: Color; dirt: Color; sand: Color }): MeshStandardMaterial {
  const m = matte({ vertexColors: true })
  const key = `road-voronoi-${colors.tarmac.getHexString()}${colors.dirt.getHexString()}${colors.sand.getHexString()}`
  m.customProgramCacheKey = () => key
  m.onBeforeCompile = (shader) => {
    shader.uniforms.roadWet = wetUniform
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 surf;
varying vec4 vSurf;
varying vec2 vWorld;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vSurf = surf;
vWorld = (modelMatrix * vec4(transformed, 1.0)).xz;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vSurf;
varying vec2 vWorld;
uniform float roadWet;
// Hashes without sine (stable at large world coordinates).
vec2 rsHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float rsHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float rsNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rsHash12(i), rsHash12(i + vec2(1.0, 0.0)), f.x), mix(rsHash12(i + vec2(0.0, 1.0)), rsHash12(i + vec2(1.0, 1.0)), f.x), f.y);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float rsPuddle = 0.0;
if (vSurf.w > 0.5) {
  // Nearest Voronoi point.
  vec2 q = vWorld / ${CELL.toFixed(2)};
  vec2 ip = floor(q);
  vec2 fp = q - ip;
  float best = 8.0;
  vec2 cell = ip;
  vec2 toPt = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 r = g + rsHash22(ip + g) * 0.8 + 0.1 - fp;
      float d = dot(r, r);
      if (d < best) { best = d; cell = ip + g; toPt = r; }
    }
  }
  vec2 off = toPt * ${CELL.toFixed(2)};
  // The weights at the cell's centre, from their gradient over the ground.
  vec3 w = vSurf.xyz;
  vec2 dpx = dFdx(vWorld);
  vec2 dpy = dFdy(vWorld);
  vec3 dwx = dFdx(vSurf.xyz);
  vec3 dwy = dFdy(vSurf.xyz);
  float det = dpx.x * dpy.y - dpx.y * dpy.x;
  float lx = dot(dpx, dpx);
  float ly = dot(dpy, dpy);
  if (abs(det) > 1e-4 * (lx + ly)) {
    vec3 gx = (dwx * dpy.y - dwy * dpx.y) / det;
    vec3 gz = (dpx.x * dwy - dpy.x * dwx) / det;
    w += gx * off.x + gz * off.y;
  } else if (lx > ly && lx > 0.0) {
    // A vertical face (the slab's sides): the ground under it is a line; follow it.
    w += dwx * (dot(dpx, off) / lx);
  } else if (ly > 0.0) {
    w += dwy * (dot(dpy, off) / ly);
  }
  w = max(w, 0.0);
  float sum = max(w.x + w.y + w.z, 1e-4);
  float h = mix(0.03, 0.97, rsHash12(cell + 17.0)) * sum;
  vec3 c;
  if (h < w.x) c = ${glslColor(colors.tarmac)};
  else if (h < w.x + w.y) {
    // Dirt: darker and lighter patches of cells, and a whisper of per-cell variation.
    float n = rsNoise((vWorld + off) / ${PATCH.toFixed(1)});
    float shade = n < 0.38 ? 0.88 : n > 0.62 ? 1.09 : 1.0;
    shade *= 0.98 + 0.04 * rsHash12(cell + 3.0);
    c = ${glslColor(colors.dirt)} * shade;
  } else c = ${glslColor(colors.sand)};
  if (roadWet > 0.0) {
    // Wet: a touch darker everywhere; puddle cells (sim/puddles.ts) hold pale, glossy water.
    c *= 1.0 - 0.12 * roadWet;
    vec2 pp = (vWorld + off) / ${PUDDLE_PATCH.toFixed(1)} + ${PUDDLE_SEED.toFixed(2)};
    if (rsNoise(pp) > ${PUDDLE_LEVEL.toFixed(3)}) {
      rsPuddle = roadWet;
      c = mix(c, vec3(0.58, 0.66, 0.76), 0.6 * roadWet);
    }
  }
  diffuseColor.rgb = c;
} else if (vSurf.w < -0.5) diffuseColor.rgb *= 1.0 - 0.3 * roadWet;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.12, rsPuddle);`,
      )
  }
  return m
}
