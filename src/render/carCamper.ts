/**
 * Procedural low-poly 60s split-screen camper van (the easter egg): a tall two-tone box, sea green below and
 * cream above with the big V on the nose, a split windscreen, a row of side windows, round headlamps,
 * cream bumpers, small white-wall wheels tucked under the body, and a surfboard on a roof rack.
 *
 * Same conventions as the rally coupe in carModel.ts: 1x scale in metres, car faces +z, local +x is the
 * car's left, ground at y = 0, one merged mesh per colour.
 */
import type { Group } from 'three'
import { Builder, type V3, type WheelStyle } from './carModel'

export const CAMPER_COLORS = {
  body: '#74b9ad',
  cream: '#f2ebd9',
  black: '#2b2e35',
  glass: '#5d8db0',
  light: '#fbf6e4',
  tail: '#9e2a24',
  reverse: '#a9a7a2',
  amber: '#f0a640',
  board: '#f2a33a',
  stripe: '#e0563f',
}

export const CAMPER_WHEEL: WheelStyle = { rim: '#f2ebd9', rimR: 0.55, rimSides: 10, wall: '#f2ebd9' }

/** Arch top above the top of the tyre at rest (1x scale). */
export const CAMPER_ARCH_RISE = 0.14

export function buildCamperShell(wheelZF: number, wheelZR: number, wheelR: number): Group {
  const b = new Builder(CAMPER_COLORS)
  const W = 0.82
  const ZF = 1.8
  const ZR = -2.25
  const sill = 0.3
  const belt = 0.98
  const roof = 1.92
  /** The nose leans back as it rises (the rounded bus front). */
  const lean = 0.2
  const noseZ = (y: number) => ZF - Math.max(0, (y - belt) / (roof - belt)) * lean

  // ── Lower body: sea green box ──
  b.hexa('body', [
    [W, sill, ZF], [-W, sill, ZF], [-W, sill, ZR], [W, sill, ZR],
    [W, belt, ZF], [-W, belt, ZF], [-W, belt, ZR], [W, belt, ZR],
  ], ['bottom', 'top'])
  // ── Upper body: cream, nose leaning back, roof edges eased ──
  b.hexa('cream', [
    [W, belt, ZF], [-W, belt, ZF], [-W, belt, ZR], [W, belt, ZR],
    [W - 0.06, roof, noseZ(roof)], [-W + 0.06, roof, noseZ(roof)], [-W + 0.06, roof, ZR + 0.08], [W - 0.06, roof, ZR + 0.08],
  ], ['bottom'])

  // ── The V on the nose: cream dipping down into the green ──
  const vz = ZF + 0.006
  b.tri('cream', [W, belt, vz], [-W, belt, vz], [0, 0.56, vz], [0, 0.7, 0])

  // ── Split windscreen on the leaning nose ──
  const sideXAt = (y: number) => W - ((y - belt) / (roof - belt)) * 0.06
  for (const sx of [1, -1]) {
    const y0 = 1.2
    const y1 = 1.68
    const xi = sx * 0.05
    const p = (x: number, y: number): V3 => [x, y, noseZ(y) + 0.012]
    b.quad('glass', p(xi, y0), p(sx * (sideXAt(y0) - 0.1), y0), p(sx * (sideXAt(y1) - 0.12), y1), p(xi, y1), [0, 1.4, 0])
  }

  // ── Side windows: a row of panes, plus the side door outline ──
  const sideX = (y: number) => sideXAt(y) + 0.006
  const pane = (z0: number, z1: number) => {
    for (const sx of [1, -1]) {
      const y0 = 1.2
      const y1 = 1.62
      b.quad('glass', [sx * sideX(y0), y0, z0], [sx * sideX(y0), y0, z1], [sx * sideX(y1), y1, z1], [sx * sideX(y1), y1, z0], [0, 1.4, 0])
    }
  }
  pane(1.5, 1.0) // cab door
  pane(0.85, 0.3)
  pane(0.15, -0.4)
  pane(-0.55, -1.1)
  pane(-1.25, -1.8)
  // Door handles and mirrors.
  for (const sx of [1, -1]) {
    b.box('black', 0.02, 0.03, 0.1, sx * (W + 0.008), 0.9, 1.05)
    b.box('black', 0.04, 0.03, 0.18, sx * (W + 0.03), 1.18, 1.6)
  }

  // ── Wheel wells: dark patches round the tyres, so the wheels sit under the body ──
  for (const zc of [wheelZF, wheelZR]) {
    const r = wheelR + 0.06
    const pts: [number, number][] = []
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * Math.PI
      pts.push([zc + Math.cos(a) * r, wheelR + Math.sin(a) * r])
    }
    b.side('black', W + 0.003, pts)
  }

  // ── Nose: round headlamps, amber indicators, chunky cream bumper ──
  for (const sx of [1, -1]) {
    b.lamp('cream', 0.13, 0.04, sx * 0.58, 0.74, ZF + 0.01, 10)
    b.lamp('light', 0.1, 0.06, sx * 0.58, 0.74, ZF + 0.03, 10)
    b.lamp('amber', 0.045, 0.04, sx * 0.58, 1.0, noseZ(1.0) + 0.02, 6)
  }
  b.box('cream', W * 2 + 0.12, 0.1, 0.14, 0, sill + 0.06, ZF + 0.07)
  b.box('black', 0.34, 0.1, 0.02, 0, sill + 0.06, ZF + 0.15, ['rear'])

  // ── Tail: engine lid vents, small lamps, bumper ──
  for (let i = 0; i < 4; i++) b.box('black', 0.5, 0.025, 0.02, 0, 1.3 + i * 0.07, ZR - 0.01, ['front'])
  for (const sx of [1, -1]) {
    b.box('tail', 0.1, 0.16, 0.04, sx * 0.68, 0.9, ZR - 0.01, ['front'])
    b.box('reverse', 0.08, 0.06, 0.03, sx * 0.5, 0.82, ZR - 0.01, ['front'])
  }
  b.box('cream', W * 2 + 0.12, 0.1, 0.14, 0, sill + 0.06, ZR - 0.07)

  // ── Roof rack and surfboard ──
  for (const z of [0.9, -0.3, -1.5]) b.box('black', W * 2 - 0.2, 0.04, 0.05, 0, roof + 0.05, z)
  for (const sx of [1, -1]) b.box('black', 0.04, 0.05, 2.5, sx * (W - 0.12), roof + 0.04, -0.3)
  const by = roof + 0.11
  const bw = 0.26
  const bt = 0.04
  b.hexa('board', [
    [0.06, by - bt, 1.25], [-0.06, by - bt, 1.25], [-bw, by - bt, -1.5], [bw, by - bt, -1.5],
    [0.06, by + bt, 1.25], [-0.06, by + bt, 1.25], [-bw, by + bt, -1.5], [bw, by + bt, -1.5],
  ], ['bottom'])
  b.hexa('board', [
    [bw, by - bt, -1.5], [-bw, by - bt, -1.5], [-0.12, by - bt, -1.95], [0.12, by - bt, -1.95],
    [bw, by + bt, -1.5], [-bw, by + bt, -1.5], [-0.12, by + bt, -1.95], [0.12, by + bt, -1.95],
  ], ['bottom', 'front'])
  b.quad('stripe', [0.04, by + bt + 0.004, 1.15], [-0.04, by + bt + 0.004, 1.15], [-0.04, by + bt + 0.004, -1.85], [0.04, by + bt + 0.004, -1.85], [0, 0, 0])

  return b.build()
}
