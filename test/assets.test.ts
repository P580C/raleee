import { describe, expect, it } from 'vitest'
import { assetProblems, buildAsset, CATALOGUE, RECIPES } from '../src/assets/catalogue'
import { isChoice, type Settings } from '../src/assets/recipe'

/** Every id that has shipped. Saved Stages refer to them, so add to this list but never take one away. */
const SHIPPED = [
  'boulder-red', 'boulder-grey', 'rocks-red', 'rocks-grey', 'stack-red', 'stack-grey',
  'pine-tall', 'pine-small', 'pine-snowy', 'tree-round', 'tree-dead',
  'house-cream', 'house-snowy', 'house-tall', 'shop-red', 'shop-blue', 'office-block', 'office-small', 'bus-shelter',
  'gate-start', 'gate-finish', 'gate-banner', 'bridge-stone', 'bridge-timber', 'tall-snow-pine', 'very-tall-snow-pine',
  'sandy-boulders', 'small-sandy-rocks', 'large-rock-stack', 'blue-tall-snow-house',
  'red-small-tall-snow-house', 'red-small-tall-house', 'large-dead-tree',
  'tall-timber-bridge',
  'rock-pillar', 'rock-block', 'rock-columns', 'rock-leaning', 'rock-buttress', 'rock-wedge', 'rock-steps', 'rock-flat', 'rock-ramp',
  'snow-shelf', 'snow-chunk', 'snow-slope', 'snow-cliff',
  'cottage-cream', 'cottage-blue', 'cottage-yellow', 'cottage-pink', 'church-snowy',
  'village-house', 'village-house-small', 'village-house-long', 'village-house-annex', 'village-house-corner',
  'village-church', 'village-chapel', 'village-hall',
  'block-green-slots', 'flats-yellow-curve', 'works-blue', 'tower-orange-curve', 'pavilion-folded-roof',
  'station-on-stilts', 'pod-roof-garden', 'block-with-crane', 'shop-ducts', 'tower-radio-mast', 'block-outside-stairs',
  'stone-wall', 'stone-wall-corner', 'fence', 'fence-corner',
  'tree-village-green', 'tree-village-olive', 'tree-village-small', 'bush-green', 'bush-olive',
]

describe('asset catalogue', () => {
  it('keeps every id that has shipped, each used once', () => {
    const ids = CATALOGUE.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...ids].sort()).toEqual([...SHIPPED].sort())
  })

  it.each(CATALOGUE.map((e) => [e.name, e] as const))('%s is ready to ship', (_, e) => {
    expect(assetProblems(e)).toEqual([])
    expect(buildAsset(e).solids.length).toBeGreaterThan(0)
  })

  it('builds the same shape from the same seed, and another from another', () => {
    for (const e of CATALOGUE) {
      const a = buildAsset(e)
      expect(buildAsset(e)).toEqual(a)
      expect(buildAsset({ ...e, seed: e.seed + 1 }).shape.positions).not.toEqual(a.shape.positions)
    }
  })

  it('reports entries that are not ready', () => {
    expect(assetProblems({ recipe: 'cloud', seed: 1, settings: {} })).toHaveLength(1)
    expect(assetProblems({ recipe: 'pine', seed: 1, settings: { height: 99 } })).toEqual(["Height can't be 99"])
    expect(assetProblems({ recipe: 'pine', seed: 1, settings: { wheels: 4 } })).toHaveLength(1)
  })
})

describe.each(Object.entries(RECIPES))('recipe %s', (id, r) => {
  it('gives a good asset at both ends of every slider', () => {
    const tries: Settings[] = [{}]
    const ends = Object.entries(r.settings).map(([k, s]) => [k, isChoice(s) ? s.options : [s.min, s.max]] as const)
    for (const [k, vs] of ends) for (const v of vs) tries.push({ [k]: v })
    for (const i of [0, 1]) tries.push(Object.fromEntries(ends.map(([k, vs]) => [k, vs[Math.min(i, vs.length - 1)]])))
    for (const settings of tries) for (let seed = 1; seed <= 10; seed++) expect(assetProblems({ recipe: id, seed, settings }), JSON.stringify({ seed, settings })).toEqual([])
  })
})

describe('solid parts', () => {
  it("a tree's is its trunk, not its branches", () => {
    const a = buildAsset(CATALOGUE.find((e) => e.id === 'pine-tall')!)
    expect(a.solids).toHaveLength(1)
    expect(Math.max(...a.solids[0].outline.map(Math.abs))).toBeLessThan(a.size[0] / 4)
  })

  it('each rock in a pile has its own', () => {
    expect(buildAsset(CATALOGUE.find((e) => e.id === 'rocks-red')!).solids).toHaveLength(4)
  })

  it('a building\'s are its walls, and a bus shelter is open at the front', () => {
    const solidAt = (id: string, x: number, z: number) =>
      buildAsset(CATALOGUE.find((e) => e.id === id)!).solids.some(({ outline: o }) => {
        for (let i = 0; i < o.length; i += 2) {
          const j = (i + 2) % o.length
          if ((o[j] - o[i]) * (z - o[i + 1]) - (o[j + 1] - o[i + 1]) * (x - o[i]) < 0) return false
        }
        return true
      })
    expect(solidAt('shop-red', 0, 0)).toBe(true)
    expect(solidAt('shop-red', 0, 5.5)).toBe(false) // under the awning
    expect(solidAt('bus-shelter', 0, 0.5)).toBe(false)
    expect(solidAt('bus-shelter', 3.3, 0.5)).toBe(true)
  })
})
