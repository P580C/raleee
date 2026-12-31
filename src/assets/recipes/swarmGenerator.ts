/**
 * The swarm generator: a clean orange drum with a yellow band, on a hub with four black legs that end in pairs
 * of wheels. It moves, so it is made of parts, each about its own joint; placeParts says where they go for a
 * pose. The recipe puts the same parts together standing still, for the editor's tray and the workshop.
 */
import { Kit, type Paint, type Ring, type Shape, type V3 } from '../kit'
import { MACHINE } from '../palette'
import { recipe, type Settings } from '../recipe'
import { FOOT_REACH } from '../../sim/swarmGenerator'

// ── Proportions (m), from the reference sheet at 9 m tall ──────────────
/** Where the drum turns on the hub, and where the legs join it (out from the middle, and up). */
const NECK = 3.1
const HIP_OUT = 1.8
const HIP_UP = 2.2
const THIGH = 1.6
const SHIN = 2.75
/** The ankle stands this far above the ground, on wheels this big. */
const ANKLE = 0.95
export const WHEEL = 0.46
/** How far it settles on its legs when it stops. */
export const CROUCH = 0.4
/** The hatch: its hinge is this far behind the middle, and it opens this far (radians). */
const HINGE = 0.98
const OPEN = 1.25
const SIDES = 20

export const PARTS = ['hub', 'drum', 'hatch', 'thigh', 'shin', 'piston', 'foot', 'wheels'] as const
export type Part = (typeof PARTS)[number]
/** How many of each a machine has. */
export const PART_COUNT: Record<Part, number> = { hub: 1, drum: 1, hatch: 1, thigh: 4, shin: 4, piston: 4, foot: 4, wheels: 4 }
/** These lean with the drum, about its neck. */
export const ON_DRUM: ReadonlySet<Part> = new Set(['drum', 'hatch'])
export const NECK_HEIGHT = NECK

/** Height of the drum's flat top above its neck. */
const drumTop = (height: number) => 0.65 + height + 0.78

/** A round bar from a to b with flat ends. */
function bar(kit: Kit, a: V3, b: V3, r: number, sides: number, paint: Paint, ends: Paint = paint): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const l = Math.hypot(...d)
  const u: V3 = Math.abs(d[1]) > 0.9 * l ? [1, 0, 0] : [d[2] / Math.hypot(d[0], d[2]), 0, -d[0] / Math.hypot(d[0], d[2])]
  const v: V3 = [(d[1] * u[2] - d[2] * u[1]) / l, (d[2] * u[0] - d[0] * u[2]) / l, (d[0] * u[1] - d[1] * u[0]) / l]
  const ring = (p: V3) => Array.from({ length: sides }, (_, i): V3 => {
    const c = Math.cos((i / sides) * Math.PI * 2) * r
    const s = Math.sin((i / sides) * Math.PI * 2) * r
    return [p[0] + u[0] * c + v[0] * s, p[1] + u[1] * c + v[1] * s, p[2] + u[2] * c + v[2] * s]
  })
  const lo = ring(a)
  const hi = ring(b)
  const inside: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    kit.tri(lo[i], lo[j], hi[j], inside, paint, 0)
    kit.tri(lo[i], hi[j], hi[i], inside, paint, 0)
    if (i > 1) {
      kit.tri(lo[0], lo[i - 1], lo[i], inside, ends, 0)
      kit.tri(hi[0], hi[i - 1], hi[i], inside, ends, 0)
    }
  }
}

/** A box beam along +z, `x` to one side: [z, half width, bottom, top] at each end. */
function beam(kit: Kit, a: [number, number, number, number], b: [number, number, number, number], paint: Paint, x = 0): void {
  const end = ([z, w, lo, hi]: [number, number, number, number]): V3[] => [[x - w, lo, z], [x + w, lo, z], [x + w, hi, z], [x - w, hi, z]]
  kit.block(end(a), end(b), paint)
}

function drum(kit: Kit, height: number, radius: number): void {
  const M = MACHINE
  const base = 0.65
  const top = base + height
  const stripe = [base + height * 0.72, base + height * 0.8]
  const rings: Ring[] = [
    { y: 0.05, r: radius * 0.66 }, { y: 0.3, r: radius * 0.66 }, { y: 0.3, r: radius * 0.86 }, { y: base, r: radius }, { y: stripe[0], r: radius }, { y: stripe[1], r: radius },
    { y: top, r: radius }, { y: top + 0.36, r: radius * 0.93 }, { y: top + 0.62, r: radius * 0.78 }, { y: top + 0.78, r: radius * 0.56 },
  ]
  kit.loft(rings, SIDES, (_, y) => (y < 0.29 ? M.dark : y > stripe[0] && y < stripe[1] ? M.stripe : y > top + 0.779 ? M.dark : M.body), { vary: 0 })
  // Vents: neat rows of slots, with a plain panel or two in each row.
  const apothem = Math.cos(Math.PI / SIDES)
  const rows: { y: number; h: number }[] = [
    { y: top - 0.32, h: 0.42 }, { y: base + height * 0.29, h: 0.34 },
    { y: base + height * 0.18, h: 0.34 }, { y: base + 0.12, h: 0.34 },
  ]
  const plain = [Math.floor(kit.rand() * 5), Math.floor(kit.rand() * 5)]
  for (const row of rows) {
    const from = plain[row === rows[0] ? 0 : 1]
    for (let i = 0; i < SIDES; i++) {
      if ((i + from) % 5 === 0) continue
      const a = ((i + 0.5) / SIDES) * Math.PI * 2
      const wide = radius * Math.sin(Math.PI / SIDES)
      const at = (u: number, y: number): V3 => {
        const out = radius * apothem + 0.025
        return [Math.sin(a) * out + Math.cos(a) * u, y, Math.cos(a) * out - Math.sin(a) * u]
      }
      for (const u of [-wide * 0.48, wide * 0.48]) {
        const q = [at(u - wide * 0.2, row.y), at(u + wide * 0.2, row.y), at(u + wide * 0.2, row.y + row.h), at(u - wide * 0.2, row.y + row.h)]
        kit.tri(q[0], q[1], q[2], [0, row.y, 0], M.dark, 0)
        kit.tri(q[0], q[2], q[3], [0, row.y, 0], M.dark, 0)
      }
    }
  }
}

const BUILD: Record<Part, (kit: Kit, height: number, radius: number) => void> = {
  hub(kit) {
    const M = MACHINE
    kit.loft([{ y: 1.8, r: 0.95 }, { y: 2.0, r: 1.2 }, { y: 2.65, r: 1.25 }, { y: 2.75, r: 1.6 }, { y: 2.95, r: 1.6 }, { y: 3.1, r: 1.35 }], 16, M.body, { vary: 0 })
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2
      bar(kit, [Math.sin(a) * 0.9, HIP_UP, Math.cos(a) * 0.9], [Math.sin(a) * (HIP_OUT - 0.1), HIP_UP, Math.cos(a) * (HIP_OUT - 0.1)], 0.36, 8, M.leg)
    }
  },
  drum,
  // About its hinge, lying shut towards +z.
  hatch(kit) {
    const M = MACHINE
    kit.loft([{ y: 0, r: 0.95, z: HINGE }, { y: 0.14, r: 0.95, z: HINGE }, { y: 0.24, r: 0.72, z: HINGE }], 14, M.body, { vary: 0 })
    bar(kit, [0, -0.01, HINGE], [0, 0.03, HINGE], 0.84, 12, M.dark)
    bar(kit, [-0.4, 0.12, 0], [0.4, 0.12, 0], 0.12, 6, M.leg)
    for (const x of [-0.3, 0.3]) beam(kit, [0, 0.08, 0.1, 0.34], [0.6, 0.08, 0.2, 0.34], M.body, x)
    for (const x of [-0.28, 0.28]) kit.box([x, 0.24, HINGE + 0.42], [0.08, 0.2, 0.08], M.body)
    kit.box([0, 0.4, HINGE + 0.42], [0.64, 0.08, 0.08], M.body)
  },
  thigh(kit) {
    const M = MACHINE
    beam(kit, [0, 0.3, -0.27, 0.27], [THIGH, 0.3, -0.25, 0.25], M.leg)
    bar(kit, [-0.4, 0, 0], [0.4, 0, 0], 0.27, 8, M.leg, M.pin)
    bar(kit, [-0.4, 0, THIGH], [0.4, 0, THIGH], 0.27, 8, M.leg, M.pin)
  },
  shin(kit) {
    const M = MACHINE
    beam(kit, [-0.1, 0.22, -0.26, 0.26], [SHIN * 0.42, 0.34, -0.3, 0.34], M.leg)
    beam(kit, [SHIN * 0.42, 0.34, -0.3, 0.34], [SHIN - 0.12, 0.25, -0.24, 0.26], M.leg)
  },
  // One metre long: stretched between the thigh and the shin.
  piston(kit) {
    bar(kit, [0, 0, 0], [0, 0, 0.55], 0.12, 6, MACHINE.pin)
    bar(kit, [0, 0, 0.55], [0, 0, 1], 0.07, 6, MACHINE.steel)
  },
  // About the ankle.
  foot(kit) {
    bar(kit, [0, -0.2, 0], [0, 0.16, 0], 0.24, 8, MACHINE.pin)
    kit.box([0, WHEEL - ANKLE - 0.1, 0], [0.2, 0.42, 0.34], MACHINE.leg)
  },
  // About the axle.
  wheels(kit) {
    for (const s of [-1, 1]) {
      bar(kit, [s * 0.16, 0, 0], [s * 0.56, 0, 0], WHEEL, 10, MACHINE.tyre)
      bar(kit, [s * 0.5, 0, 0], [s * 0.6, 0, 0], WHEEL * 0.5, 5, MACHINE.steel)
    }
  },
}

/** One part as a shape of its own. Every face is kept, since it turns. */
export function buildPart(part: Part, seed: number, s: Settings): Shape {
  const kit = new Kit(seed, true)
  BUILD[part](kit, s.height as number, s.radius as number)
  return kit.finish().shape
}

/** How a machine stands: what placeParts needs of a pose, about its own middle and facing +z. */
export interface Stance {
  /** Height of each foot's ground above the machine's own. */
  feet: ArrayLike<number>
  crouch: number
  /** Way the wheels point, how far they have turned, and how far open the hatch is (0..1). */
  steer: number
  spin: number
  hatch: number
}

/** Put a part at (x, y, z), turned by `yaw` and then tipped up by `pitch` (radians), stretched `long` times along z. */
export type Place = (part: Part, k: number, x: number, y: number, z: number, yaw: number, pitch: number, long: number) => void

/** Where every part goes. Allocates nothing. The parts on the drum are given about its neck. */
export function placeParts(s: Stance, height: number, place: Place): void {
  const sink = s.crouch * CROUCH
  place('hub', 0, 0, -sink, 0, 0, 0, 1)
  place('drum', 0, 0, 0, 0, 0, 0, 1)
  place('hatch', 0, 0, drumTop(height), -HINGE, 0, s.hatch * OPEN, 1)
  const hip = HIP_UP - sink
  const across = FOOT_REACH - HIP_OUT
  for (let k = 0; k < 4; k++) {
    const yaw = Math.PI / 4 + (k * Math.PI) / 2
    const sx = Math.sin(yaw)
    const sz = Math.cos(yaw)
    const ground = s.feet[k]
    // Knee up: two bones from the hip to the ankle.
    const up = ground + ANKLE - hip
    const d = Math.max(SHIN - THIGH + 0.02, Math.min(THIGH + SHIN - 0.02, Math.hypot(across, up)))
    const thigh = Math.atan2(up, across) + Math.acos((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d))
    const kneeOut = HIP_OUT + Math.cos(thigh) * THIGH
    const kneeUp = hip + Math.sin(thigh) * THIGH
    const shin = Math.atan2(ground + ANKLE - kneeUp, FOOT_REACH - kneeOut)
    place('thigh', k, sx * HIP_OUT, hip, sz * HIP_OUT, yaw, thigh, 1)
    place('shin', k, sx * kneeOut, kneeUp, sz * kneeOut, yaw, shin, 1)
    // From under the thigh to the inside of the shin.
    const aOut = HIP_OUT + Math.cos(thigh) * THIGH * 0.55 + Math.sin(thigh) * 0.2
    const aUp = hip + Math.sin(thigh) * THIGH * 0.55 - Math.cos(thigh) * 0.2
    const bOut = kneeOut + Math.cos(shin) * SHIN * 0.55 + Math.sin(shin) * 0.25
    const bUp = kneeUp + Math.sin(shin) * SHIN * 0.55 - Math.cos(shin) * 0.25
    place('piston', k, sx * aOut, aUp, sz * aOut, yaw, Math.atan2(bUp - aUp, bOut - aOut), Math.hypot(bOut - aOut, bUp - aUp))
    place('foot', k, sx * FOOT_REACH, ground + ANKLE, sz * FOOT_REACH, s.steer, 0, 1)
    place('wheels', k, sx * FOOT_REACH, ground + WHEEL, sz * FOOT_REACH, s.steer, -s.spin, 1)
  }
}

const STANDING: Stance = { feet: [0, 0, 0, 0], crouch: 0, steer: 0, spin: 0, hatch: 0 }

export const swarmGenerator = recipe({
  label: 'Swarm generator',
  group: 'machines',
  sits: 'ground',
  moves: true,
  settings: {
    height: { label: 'Body height', min: 3, max: 5, step: 0.1, default: 4 },
    radius: { label: 'Body width', min: 1.5, max: 1.9, step: 0.05, default: 1.7 },
  },
  build(kit, s) {
    const seed = Math.floor(kit.rand() * 1e9)
    const shapes = Object.fromEntries(PARTS.map((p) => [p, buildPart(p, seed, s)])) as Record<Part, Shape>
    placeParts(STANDING, s.height, (part, _, x, y, z, yaw, pitch, long) => {
      const neck = ON_DRUM.has(part) ? NECK : 0
      const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)]
      kit.add(shapes[part], (v) => {
        const vz = v[2] * long
        const up = v[1] * cp + vz * sp
        const on = vz * cp - v[1] * sp
        return [x + v[0] * cy + on * sy, neck + y + up, z - v[0] * sy + on * cy]
      })
    })
    // Between and round its feet: a car can't drive in under it.
    const wide = FOOT_REACH * Math.SQRT2 + 1.1
    kit.solidBox(0, 0, wide, wide, NECK + drumTop(s.height))
  },
})
