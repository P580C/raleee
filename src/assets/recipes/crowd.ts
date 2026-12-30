/**
 * Crowds: groups of simple blocky people. The recipe draws them standing, for the editor and the workshop; in
 * a race the same people (peopleOf) are moved by src/sim/crowd.ts and drawn by src/render/crowdView.ts.
 */
import { seeded, type Kit, type V3 } from '../kit'
import { CROWD } from '../palette'
import { recipe, type Settings } from '../recipe'

export interface PersonLook {
  /** Where they stand in the group (m) and which way they face (radians about +y, 0 = +z). */
  x: number
  z: number
  turn: number
  /** Size beside an ordinary person. */
  size: number
  top: string
  legs: string
  skin: string
  hair: string
}

/** One box of a person: its size and middle (m) for an ordinary person, standing, facing +z. */
export interface BodyPart {
  part: 'top' | 'legs' | 'skin' | 'hair'
  size: V3
  at: V3
  /** Limbs swing about their top end: left or right. */
  limb?: 'arm' | 'leg'
}
/** About 3.4 m tall, twice life size like the cars. */
export const BODY: readonly BodyPart[] = [
  { part: 'top', size: [0.95, 1.15, 0.55], at: [0, 2.05, 0] },
  { part: 'skin', size: [0.52, 0.5, 0.5], at: [0, 2.92, 0] },
  { part: 'hair', size: [0.58, 0.2, 0.58], at: [0, 3.24, -0.02] },
  { part: 'legs', size: [0.38, 1.5, 0.42], at: [-0.25, 0.75, 0], limb: 'leg' },
  { part: 'legs', size: [0.38, 1.5, 0.42], at: [0.25, 0.75, 0], limb: 'leg' },
  { part: 'top', size: [0.26, 1.15, 0.3], at: [-0.62, 2.03, 0], limb: 'arm' },
  { part: 'top', size: [0.26, 1.15, 0.3], at: [0.62, 2.03, 0], limb: 'arm' },
]

/** The people in a Crowd: the same seed and settings always give the same ones. */
export function peopleOf(seed: number, s: { people: number; width: number; depth: number }): PersonLook[] {
  const rand = seeded(seed * 31 + 7)
  const pick = (from: readonly string[]) => from[Math.floor(rand() * from.length)]
  const out: PersonLook[] = []
  for (let k = 0; k < s.people; k++) {
    // Of a few places, the one with the most room.
    let x = 0
    let z = 0
    let room = -1
    for (let t = 0; t < 12; t++) {
      const tx = (rand() - 0.5) * s.width
      const tz = (rand() - 0.5) * s.depth
      const d = out.reduce((m, p) => Math.min(m, Math.hypot(p.x - tx, p.z - tz)), 99)
      if (d > room) [x, z, room] = [tx, tz, d]
    }
    out.push({ x, z, turn: (rand() - 0.5) * 1.2, size: 0.88 + rand() * 0.2, top: pick(CROWD.tops), legs: pick(CROWD.legs), skin: pick(CROWD.skin), hair: pick(CROWD.hair) })
  }
  return out
}

function person(kit: Kit, p: PersonLook): void {
  const c = Math.cos(p.turn)
  const s = Math.sin(p.turn)
  for (const b of BODY) {
    const [w, h, d] = b.size
    const ring = (y: number) =>
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]): V3 => {
        const x = (b.at[0] + (i * w) / 2) * p.size
        const z = (b.at[2] + (j * d) / 2) * p.size
        return [p.x + x * c + z * s, y * p.size, p.z - x * s + z * c]
      })
    kit.block(ring(b.at[1] - h / 2), ring(b.at[1] + h / 2), p[b.part])
  }
}

export const crowd = recipe({
  label: 'Crowd',
  group: 'crowds',
  sits: 'ground',
  settings: {
    people: { label: 'People', min: 2, max: 16, step: 1, default: 9 },
    width: { label: 'Width', min: 3, max: 24, step: 0.5, default: 9 },
    depth: { label: 'Depth', min: 1.5, max: 12, step: 0.5, default: 6 },
  },
  build(kit, s) {
    for (const p of peopleOf(kit.seed, s)) person(kit, p)
  },
})

/** peopleOf for a catalogue entry's full settings. */
export const crowdPeople = (seed: number, s: Settings) => peopleOf(seed, s as { people: number; width: number; depth: number })
