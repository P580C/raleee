/**
 * The asset catalogue: catalogue.json lists every asset the game can place, each a recipe with its settings
 * and seed. Make new entries in the workshop (workshop.html), whose COPY ENTRY button gives the JSON.
 *
 * An id is fixed for good once it has shipped, because saved Stages refer to it (test/assets.test.ts).
 */
import data from './catalogue.json'
import { Kit, type Shape, type Solid, type V3 } from './kit'
import { isChoice, TRIANGLE_LIMIT, type Group, type Recipe, type Settings } from './recipe'
import { busShelter, house, office, shop } from './recipes/buildings'
import { stoneBridge, timberBridge } from './recipes/bridges'
import { gate } from './recipes/gates'
import { commsTower, craneBlock, ductShop, podHouse, stairBlock, stiltStation } from './recipes/industrial'
import { foldedRoof, roundFlats, roundTower, slotBlock, works } from './recipes/modern'
import { boulders, cutRock, rockStack } from './recipes/rocks'
import { bush, deadTree, pine, roundTree } from './recipes/trees'
import { church, cottage, fence, stoneWall, villageHouse } from './recipes/village'

export const RECIPES: Record<string, Recipe> = { boulders, rockStack, cutRock, pine, roundTree, deadTree, bush, house, shop, office, busShelter, cottage, villageHouse, church, slotBlock, roundFlats, works, roundTower, foldedRoof, stiltStation, podHouse, craneBlock, ductShop, commsTower, stairBlock, gate, stoneBridge, timberBridge, stoneWall, fence }

export interface AssetEntry {
  id: string
  name: string
  recipe: string
  seed: number
  /** Settings left out use the recipe's defaults. */
  settings: Settings
}

export const CATALOGUE = data as AssetEntry[]

export interface Asset {
  group: Group
  sits: Recipe['sits']
  shape: Shape
  /** Solid parts (local x, z). Empty = drive straight through it. */
  solids: Solid[]
  /** Width, height above the ground (or Road), depth (m). */
  size: V3
  /** Height of its lowest corners: below 0 for the feet of something on the Road (see fitToRoad). */
  low: number
}

/** Every setting of a recipe: the given values, or its defaults. */
export function fullSettings(r: Recipe, given: Settings = {}): Settings {
  return Object.fromEntries(Object.entries(r.settings).map(([k, s]) => [k, given[k] ?? s.default]))
}

export function buildAsset(e: Pick<AssetEntry, 'recipe' | 'seed' | 'settings'>): Asset {
  const r = RECIPES[e.recipe]
  if (!r) throw new Error(`Unknown recipe "${e.recipe}"`)
  const kit = new Kit(e.seed)
  r.build(kit, fullSettings(r, e.settings))
  return { group: r.group, sits: r.sits, ...kit.finish(r.centred) }
}

export interface PlaceableAsset extends Asset {
  entry: AssetEntry
  /** Footprint radius (m), for picking and spacing. */
  radius: number
}

const built = new Map<string, PlaceableAsset>()

/** A catalogue asset, built once and shared. Undefined for an id no longer in the catalogue (a LEGO Mound). */
export function assetById(id: string): PlaceableAsset | undefined {
  let a = built.get(id)
  const entry = a ? undefined : CATALOGUE.find((e) => e.id === id)
  if (entry) {
    const asset = buildAsset(entry)
    built.set(id, (a = { ...asset, entry, radius: Math.hypot(asset.size[0], asset.size[2]) / 2 }))
  }
  return a
}

/** What anything standing on the Road must leave clear for the cars (m). */
const ROAD_WIDTH = 14
const ROAD_HEIGHT = 4.5

/** No triangle reaches into the space cars drive through (x is across the Road). */
function clearsRoad(a: Asset): boolean {
  const p = a.shape.positions
  for (let i = 0; i < p.length; i += 9) {
    if (Math.min(p[i + 1], p[i + 4], p[i + 7]) >= ROAD_HEIGHT || Math.max(p[i + 1], p[i + 4], p[i + 7]) < 0) continue
    if (Math.min(p[i], p[i + 3], p[i + 6]) < ROAD_WIDTH / 2 && Math.max(p[i], p[i + 3], p[i + 6]) > -ROAD_WIDTH / 2) return false
  }
  return a.solids.every((s) => {
    if (s.top < 0) return true
    const xs = s.outline.filter((_, i) => i % 2 === 0)
    return Math.min(...xs) >= ROAD_WIDTH / 2 || Math.max(...xs) <= -ROAD_WIDTH / 2
  })
}

/** What stops an entry from shipping, in plain words. Empty = good. */
export function assetProblems(e: Pick<AssetEntry, 'recipe' | 'seed' | 'settings'>): string[] {
  const r = RECIPES[e.recipe]
  if (!r) return [`there is no recipe called "${e.recipe}"`]
  const out: string[] = []
  for (const [k, v] of Object.entries(e.settings)) {
    const s = r.settings[k]
    if (!s) out.push(`"${k}" is not a setting of ${r.label}`)
    else if (isChoice(s) ? !s.options.includes(v as string) : typeof v !== 'number' || !(v >= s.min && v <= s.max)) out.push(`${s.label} can't be ${v}`)
  }
  if (out.length) return out
  const a = buildAsset(e)
  const p = a.shape.positions
  const limit = TRIANGLE_LIMIT[a.group]
  if (!p.length) return ['it is empty']
  if (!p.every(Number.isFinite) || !a.shape.colors.every(Number.isFinite)) return ['its shape is broken']
  if (a.shape.triangles > limit) out.push(`it uses ${a.shape.triangles} triangles (limit ${limit})`)
  let low = Infinity
  for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i])
  if (a.sits === 'ground' && Math.abs(low) > 0.05) out.push(`it stands ${low.toFixed(2)} m off the ground`)
  if (a.sits === 'road' && !clearsRoad(a)) out.push(`it leaves less than ${ROAD_WIDTH} m of Road or ${ROAD_HEIGHT} m of height clear`)
  for (const s of a.solids) if (s.outline.length < 6 || !(s.top > s.bottom)) out.push('one of its solid parts is broken')
  return out
}
