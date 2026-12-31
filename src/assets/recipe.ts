/**
 * What a recipe is: a function that builds one kind of asset from a few settings and a seed. The workshop
 * page draws a slider for each number setting and buttons for each choice.
 */
import type { Kit } from './kit'

export const GROUPS = ['rocks', 'trees', 'buildings', 'bridges', 'gates', 'props', 'machines'] as const
export type Group = (typeof GROUPS)[number]

/** Most triangles an asset may use, by group. */
export const TRIANGLE_LIMIT: Record<Group, number> = { rocks: 250, trees: 150, buildings: 500, bridges: 500, gates: 500, props: 200, machines: 2200 }

export interface NumberSetting {
  label: string
  min: number
  max: number
  step: number
  default: number
}
export interface ChoiceSetting {
  label: string
  options: readonly string[]
  default: string
}
export type Setting = NumberSetting | ChoiceSetting
export type Settings = Record<string, number | string>

export const isChoice = (s: Setting): s is ChoiceSetting => 'options' in s

type Values<S> = { [K in keyof S]: S[K] extends { options: readonly (infer O)[] } ? O : number }

export interface Recipe {
  label: string
  group: Group
  /** What it stands on: the ground, or the Road (gates and bridges). */
  sits: 'ground' | 'road'
  settings: Record<string, Setting>
  /** Drives about by itself (src/sim/swarmGenerator.ts) instead of staying where it is placed. */
  moves?: boolean
  /** Move the middle of the footprint to the origin (for shapes with no natural centre, like a rock pile). */
  centred?: boolean
  build(kit: Kit, s: Settings): void
}

/** Declare a recipe with its settings typed inside `build`. */
export function recipe<const S extends Record<string, Setting>>(
  r: Omit<Recipe, 'settings' | 'build'> & { settings: S; build(kit: Kit, s: Values<S>): void },
): Recipe {
  return r as unknown as Recipe
}
