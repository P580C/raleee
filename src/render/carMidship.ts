/**
 * Procedural low-poly mid-engined Group B rally car: a short, wide, stubby wedge in white with blue side
 * stripes, a low sloping nose, the cabin pushed forward, a long engine cover sloping from the roof to the
 * tail with black louvres and side scoops, box-flared arches and a big rear wing.
 *
 * Same conventions as the rally coupe in carModel.ts: 1x scale in metres, car faces +z, local +x is the
 * car's left, ground at y = 0, one merged mesh per colour.
 */
import type { Group } from 'three'
import { Builder, type WheelStyle } from './carModel'

export const MIDSHIP_COLORS = {
  body: '#f2f0ea',
  blue: '#2f62b0',
  black: '#2b2e35',
  glass: '#5d8db0',
  light: '#fbf6e4',
  tail: '#9e2a24',
  reverse: '#a9a7a2',
  amber: '#f0a640',
}

export const MIDSHIP_WHEEL: WheelStyle = { rim: '#f3f3ef', rimR: 0.68, rimSides: 6 }

/** Arch top above the top of the tyre at rest (1x scale). */
export const MIDSHIP_ARCH_RISE = 0.12

export function buildMidshipShell(wheelZF: number, wheelZR: number, wheelR: number): Group {
  const b = new Builder(MIDSHIP_COLORS)
  const W = 0.76
  const ZF = 1.95
  const ZR = -1.95
  const sill = 0.24
  /** Shoulder line: a low nose rising steeply to the windscreen, then level to the tail. */
  const waist = (z: number) => (z > 0.5 ? 0.56 + ((ZF - z) / (ZF - 0.5)) * 0.2 : 0.76)

  // ── Lower body: the nose wedge and the level rear half ──
  b.hexa('body', [
    [W, sill, ZF], [-W, sill, ZF], [-W, sill, 0.5], [W, sill, 0.5],
    [W - 0.02, waist(ZF), ZF - 0.06], [-W + 0.02, waist(ZF), ZF - 0.06], [-W, waist(0.5), 0.5], [W, waist(0.5), 0.5],
  ], ['bottom', 'rear'])
  b.hexa('body', [
    [W, sill, 0.5], [-W, sill, 0.5], [-W, sill, ZR], [W, sill, ZR],
    [W, waist(0.5), 0.5], [-W, waist(0.5), 0.5], [-W, waist(ZR), ZR], [W, waist(ZR), ZR],
  ], ['bottom', 'front', 'top'])

  // ── Cabin, forward: glass greenhouse and white roof ──
  const zWs = 0.5
  const zRg = -0.62
  const roof = 1.22
  const zRoofF = -0.02
  const zRoofR = -0.52
  const gW = 0.72
  const rW = 0.6
  b.hexa('glass', [
    [gW, waist(zWs), zWs], [-gW, waist(zWs), zWs], [-gW, waist(zRg), zRg], [gW, waist(zRg), zRg],
    [rW, roof, zRoofF], [-rW, roof, zRoofF], [-rW, roof, zRoofR], [rW, roof, zRoofR],
  ], ['bottom'])
  b.hexa('body', [
    [rW + 0.02, roof - 0.02, zRoofF + 0.02], [-rW - 0.02, roof - 0.02, zRoofF + 0.02], [-rW - 0.02, roof - 0.02, zRoofR - 0.02], [rW + 0.02, roof - 0.02, zRoofR - 0.02],
    [rW, roof + 0.04, zRoofF], [-rW, roof + 0.04, zRoofF], [-rW, roof + 0.04, zRoofR], [rW, roof + 0.04, zRoofR],
  ], ['bottom'])
  // Small roof spoiler on the trailing edge.
  b.box('black', rW * 2, 0.05, 0.12, 0, roof + 0.06, zRoofR + 0.02)

  // ── Engine cover: slopes from the roof down to the tail ──
  const coverTop = (z: number) => roof - 0.02 - ((zRoofR - z) / (zRoofR - ZR)) * 0.26
  b.hexa('body', [
    [W, waist(zRg), zRg], [-W, waist(zRg), zRg], [-W, waist(ZR), ZR], [W, waist(ZR), ZR],
    [rW + 0.02, coverTop(zRoofR - 0.02), zRoofR - 0.02], [-rW - 0.02, coverTop(zRoofR - 0.02), zRoofR - 0.02],
    [-W + 0.06, coverTop(ZR + 0.06), ZR + 0.06], [W - 0.06, coverTop(ZR + 0.06), ZR + 0.06],
  ], ['bottom'])
  // Louvres across the cover.
  for (let i = 0; i < 4; i++) {
    const z0 = -0.85 - i * 0.2
    const z1 = z0 - 0.08
    const x = 0.42
    b.quad('black', [x, coverTop(z0) + 0.008, z0], [-x, coverTop(z0) + 0.008, z0], [-x, coverTop(z1) + 0.008, z1], [x, coverTop(z1) + 0.008, z1], [0, 0, -1.2])
  }

  // ── Box-flared arches ──
  const flareW = 0.2
  for (const zc of [wheelZF, wheelZR]) {
    const l = wheelR + 0.16
    for (const sx of [1, -1]) {
      const xi = sx * (W - 0.02)
      const xo = sx * (W + flareW)
      const top = wheelR * 2 + MIDSHIP_ARCH_RISE
      const yb = wheelR - 0.02
      const topIn = Math.max(top + 0.02, waist(zc) + 0.02)
      b.hexa('body', [
        [xi, yb, zc + l], [xo, yb, zc + l - 0.05], [xo, yb, zc - l + 0.05], [xi, yb, zc - l],
        [xi, topIn, zc + l - 0.06], [xo - sx * 0.03, top, zc + l - 0.1], [xo - sx * 0.03, top, zc - l + 0.1], [xi, topIn, zc - l + 0.06],
      ], ['bottom'])
    }
  }

  // ── Livery and details on the sides ──
  const sx0 = W + 0.004
  // Two blue stripes the length of the car.
  b.side('blue', sx0, [[1.8, 0.42], [-1.9, 0.42], [-1.9, 0.5], [1.8, 0.5]])
  b.side('blue', sx0, [[1.6, 0.54], [-1.9, 0.54], [-1.9, 0.58], [1.6, 0.58]])
  // Side scoop feeding the engine, behind the door.
  b.side('black', sx0 + 0.002, [[-0.7, 0.72], [-1.15, 0.72], [-1.15, 0.6], [-0.95, 0.6]])
  for (const sx of [1, -1]) b.box('black', 0.1, 0.08, 0.1, sx * (W + 0.03), waist(0.42) + 0.06, 0.42)
  // Blue stripe pair up the bonnet.
  for (const sx of [1, -1]) {
    const x0 = sx * 0.1
    const x1 = sx * 0.2
    const y = (z: number) => waist(z) + 0.006
    b.quad('blue', [x0, y(1.85), 1.85], [x1, y(1.85), 1.85], [x1, y(0.55), 0.55], [x0, y(0.55), 0.55], [0, 0, 1.2])
  }

  // ── Nose: black intake, rectangular headlamps, two spot lamps ──
  const nz = ZF - 0.01
  b.box('black', 1.1, 0.12, 0.04, 0, 0.36, nz, ['rear'])
  for (const sx of [1, -1]) {
    b.box('light', 0.24, 0.1, 0.04, sx * 0.5, 0.48, nz + 0.005, ['rear'])
    b.box('amber', 0.08, 0.05, 0.04, sx * 0.7, 0.42, nz, ['rear'])
    b.lamp('light', 0.07, 0.08, sx * 0.24, 0.36, ZF + 0.04)
  }
  b.box('black', W * 2 + 0.04, 0.06, 0.12, 0, sill + 0.02, ZF - 0.02)

  // ── Tail: round lamps, reversing lamps inboard, black panel, big wing ──
  b.box('black', W * 2 - 0.04, 0.24, 0.03, 0, 0.6, ZR - 0.005, ['front'])
  for (const sx of [1, -1]) {
    b.lamp('tail', 0.08, 0.04, sx * 0.56, 0.62, ZR - 0.02, 8)
    b.lamp('tail', 0.08, 0.04, sx * 0.38, 0.62, ZR - 0.02, 8)
    b.box('reverse', 0.1, 0.07, 0.04, sx * 0.16, 0.62, ZR - 0.02, ['front'])
  }
  b.box('black', W * 2 + 0.02, 0.1, 0.08, 0, sill + 0.04, ZR + 0.02)
  const wingY = coverTop(ZR + 0.2) + 0.2
  for (const sx of [1, -1]) b.box('black', 0.05, 0.22, 0.12, sx * 0.55, wingY - 0.1, ZR + 0.2)
  b.hexa('body', [
    [0.86, wingY, ZR + 0.42], [-0.86, wingY, ZR + 0.42], [-0.86, wingY - 0.01, ZR - 0.02], [0.86, wingY - 0.01, ZR - 0.02],
    [0.86, wingY + 0.03, ZR + 0.42], [-0.86, wingY + 0.03, ZR + 0.42], [-0.86, wingY + 0.08, ZR - 0.02], [0.86, wingY + 0.08, ZR - 0.02],
  ])
  for (const sx of [1, -1]) b.box('blue', 0.03, 0.16, 0.5, sx * 0.875, wingY + 0.02, ZR + 0.2)

  return b.build()
}
