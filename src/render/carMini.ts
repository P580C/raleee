/**
 * Procedural low-poly classic 60s rally Mini: tiny and upright, red body with a white roof and white bonnet
 * stripes, a chrome grille between big round headlamps, two spot lamps on the bumper, black arch extensions
 * and small silver wheels pushed right out to the corners.
 *
 * Same conventions as the rally coupe in carModel.ts: 1x scale in metres, car faces +z, local +x is the
 * car's left, ground at y = 0, one merged mesh per colour. Its own wheel positions come from the car's
 * tuning (cars.ts): a short wheelbase and narrow track.
 */
import type { Group } from 'three'
import { Builder, type WheelStyle } from './carModel'

export const MINI_COLORS = {
  body: '#c8342c',
  white: '#f3f1ea',
  black: '#2b2e35',
  chrome: '#c9cdd2',
  glass: '#5d8db0',
  light: '#fbf6e4',
  tail: '#9e2a24',
  reverse: '#a9a7a2',
  amber: '#f0a640',
}

export const MINI_WHEEL: WheelStyle = { rim: '#d8dade', rimR: 0.7, rimSides: 8 }

/** Arch top above the top of the tyre at rest (1x scale). */
export const MINI_ARCH_RISE = 0.08

export function buildMiniShell(wheelZF: number, wheelZR: number, wheelR: number): Group {
  const b = new Builder(MINI_COLORS)
  const W = 0.68
  const ZF = 1.5
  const ZR = -1.5
  const sill = 0.2
  const waist = 0.78

  // ── Lower body: a slightly rounded box, the nose dropping to a short bonnet ──
  b.hexa('body', [
    [W, sill, ZF], [-W, sill, ZF], [-W, sill, ZR], [W, sill, ZR],
    [W - 0.04, waist - 0.06, ZF - 0.08], [-W + 0.04, waist - 0.06, ZF - 0.08], [-W + 0.02, waist, ZR + 0.04], [W - 0.02, waist, ZR + 0.04],
  ], ['bottom'])

  // ── Greenhouse: upright glass, white roof slab, body-colour pillars ──
  const zWs = 0.72
  const zRg = -1.32
  const roof = 1.33
  const gx0 = W - 0.04
  const gx1 = W - 0.1
  const wy = (z: number) => waist - 0.06 + ((ZF - 0.08 - z) / (ZF - 0.08 - ZR - 0.04)) * 0.06
  b.hexa('glass', [
    [gx0, wy(zWs), zWs], [-gx0, wy(zWs), zWs], [-gx0, wy(zRg), zRg], [gx0, wy(zRg), zRg],
    [gx1, roof, 0.42], [-gx1, roof, 0.42], [-gx1, roof, -1.16], [gx1, roof, -1.16],
  ], ['bottom'])
  b.hexa('white', [
    [gx1 + 0.04, roof - 0.03, 0.47], [-gx1 - 0.04, roof - 0.03, 0.47], [-gx1 - 0.04, roof - 0.03, -1.21], [gx1 + 0.04, roof - 0.03, -1.21],
    [gx1 + 0.03, roof + 0.05, 0.44], [-gx1 - 0.03, roof + 0.05, 0.44], [-gx1 - 0.03, roof + 0.05, -1.18], [gx1 + 0.03, roof + 0.05, -1.18],
  ], ['bottom'])
  for (const sx of [1, -1]) {
    const pill = (zb: number, zt: number, w: number) =>
      b.hexa('body', [
        [sx * (gx0 + 0.012), wy(zb), zb + w], [sx * (gx0 - 0.04), wy(zb), zb + w], [sx * (gx0 - 0.04), wy(zb), zb - w], [sx * (gx0 + 0.012), wy(zb), zb - w],
        [sx * (gx1 + 0.012), roof - 0.02, zt + w], [sx * (gx1 - 0.04), roof - 0.02, zt + w], [sx * (gx1 - 0.04), roof - 0.02, zt - w], [sx * (gx1 + 0.012), roof - 0.02, zt - w],
      ], ['bottom'])
    pill(zWs - 0.03, 0.43, 0.035) // A
    pill(-0.3, -0.3, 0.04) // B
    pill(zRg + 0.06, -1.15, 0.06) // C
    b.box('chrome', 0.08, 0.07, 0.09, sx * (W + 0.03), waist + 0.04, 0.55)
    // The external seam down each side, a Mini tell-tale.
    b.box('body', 0.03, 0.05, ZF - ZR - 0.3, sx * (W + 0.005), waist - 0.04, 0)
  }

  // ── Black arch extensions, wheels out at the corners ──
  for (const zc of [wheelZF, wheelZR]) {
    const l = wheelR + 0.1
    for (const sx of [1, -1]) {
      const xi = sx * (W - 0.02)
      const xo = sx * (W + 0.14)
      const top = wheelR * 2 + MINI_ARCH_RISE
      const yb = wheelR
      b.hexa('black', [
        [xi, yb, zc + l], [xo, yb, zc + l - 0.06], [xo, yb, zc - l + 0.06], [xi, yb, zc - l],
        [xi, top + 0.03, zc + l - 0.08], [xo - sx * 0.03, top, zc + l - 0.14], [xo - sx * 0.03, top, zc - l + 0.14], [xi, top + 0.03, zc - l + 0.08],
      ], ['bottom'])
    }
  }

  // ── Bonnet stripes: two white bands from the nose to the windscreen ──
  for (const sx of [1, -1]) {
    const x0 = sx * 0.12
    const x1 = sx * 0.24
    const yb = (z: number) => wy(z) + 0.006
    b.quad('white', [x0, yb(ZF - 0.1), ZF - 0.1], [x1, yb(ZF - 0.1), ZF - 0.1], [x1, yb(zWs + 0.02), zWs + 0.02], [x0, yb(zWs + 0.02), zWs + 0.02], [0, 0, 0.5])
  }

  // ── Nose: chrome grille, big round headlamps, two spot lamps on the bumper ──
  const nz = ZF
  b.box('chrome', 0.56, 0.2, 0.03, 0, 0.5, nz - 0.01, ['rear'])
  for (const y of [0.45, 0.5, 0.55]) b.box('black', 0.5, 0.018, 0.02, 0, y, nz + 0.01, ['rear'])
  for (const sx of [1, -1]) {
    b.lamp('chrome', 0.13, 0.04, sx * 0.48, 0.58, nz - 0.04, 10)
    b.lamp('light', 0.105, 0.06, sx * 0.48, 0.58, nz - 0.01, 10)
    b.lamp('light', 0.075, 0.08, sx * 0.2, 0.36, nz + 0.1, 8)
    b.box('amber', 0.08, 0.05, 0.03, sx * 0.48, 0.4, nz, ['rear'])
  }
  b.box('chrome', W * 2 + 0.04, 0.07, 0.08, 0, sill + 0.06, ZF + 0.03)

  // ── Tail: small upright lamps, reversing lamps inboard, chrome bumper ──
  for (const sx of [1, -1]) {
    b.box('tail', 0.1, 0.18, 0.04, sx * 0.58, 0.6, ZR - 0.01, ['front'])
    b.box('reverse', 0.08, 0.06, 0.03, sx * 0.44, 0.52, ZR - 0.01, ['front'])
  }
  b.box('chrome', W * 2 + 0.04, 0.07, 0.08, 0, sill + 0.06, ZR - 0.03)

  return b.build()
}
