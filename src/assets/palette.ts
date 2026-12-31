/** The colours assets share, after reference/map.jpg. */
export const PALETTE = {
  bark: '#7a5a44',
  deadWood: '#8a6a55',
  pine: '#2f6b57',
  olive: '#7d7a52',
  leaf: '#7fb04a',
  forest: '#5f8a45',
  moss: '#a39c42',
  autumn: '#d08a3c',
  snow: '#eef3fb',
} as const

/** Rock colours: cut sides, and the paler tops the light has bleached. Red matches the cut hillsides. */
export const ROCK = {
  red: { side: '#a9583f', top: '#c98a6c' },
  grey: { side: '#7f838c', top: '#a6a9ae' },
  sand: { side: '#d29660', top: '#e6b683' },
  pale: { side: '#a3a7ad', top: '#d3d4d2' },
  snow: { side: '#777380', top: PALETTE.snow },
} as const

/** Building colours, after the house, shops and offices in reference/map.jpg. */
export const BUILDING = {
  cream: '#e9dcbc',
  white: '#eceae4',
  blue: '#4d8fd0',
  red: '#e0564f',
  teal: '#3a7f7d',
  glass: '#5fa9a8',
  window: '#5d8db0',
  door: '#6b4a3a',
  brick: '#a9583f',
  slate: '#5c6270',
  roof: '#a9a5a6',
  trim: '#cfd6d8',
  concrete: '#b3b3b8',
  snow: PALETTE.snow,
} as const

/** Village colours, after the reference sheets: walls, the trim round doors and windows, and a bare roof. */
export const VILLAGE = {
  cream: { wall: '#e2d5b8', trim: '#c7b795', roof: '#e9dabb' },
  blue: { wall: '#a3b8d4', trim: '#8299bd', roof: '#8fa6c8' },
  yellow: { wall: '#e8d08a', trim: '#cbb06a', roof: '#d9bf78' },
  pink: { wall: '#dd8078', trim: '#c4665f', roof: '#e58d84' },
  white: { wall: '#efe9dc', trim: '#b5a792', roof: '#b9553a' },
} as const
export const ROOF = { red: '#b9553a', slate: BUILDING.slate, snow: PALETTE.snow } as const
export const VILLAGE_PART = {
  plank: '#8fb0c4',
  plankLine: '#7697ad',
  stone: '#b5a792',
  cap: '#cabfab',
  stoneDark: '#9b8d79',
  brick: '#cfae9c',
  dark: '#5b6470',
  wood: '#8a6a4f',
  woodPale: '#a07c5c',
} as const

/** The modern buildings (recipes/modern.ts), after their paper model sheet. */
export const MODERN = {
  coral: '#e36a4a',
  teal: '#23686d',
  tealLight: '#3f8b8d',
  green: '#93bd9f',
  greenDark: '#7da78a',
  yellow: '#efd65c',
  yellowDark: '#d3b944',
  blue: '#459fbd',
  orange: '#eea640',
  tan: '#cbb08e',
  apricot: '#ebb56c',
  apricotDark: '#d59f58',
  cream: '#f3e6cf',
  olive: '#7b8444',
  salmon: '#f08c76',
  mint: '#96c6a9',
  pale: '#f4f1e8',
} as const

/** The concrete and steel buildings (recipes/industrial.ts), after their reference sheets, with dark blue for the orange. */
export const INDUSTRIAL = {
  blue: '#2a4270',
  blueDark: '#203457',
  concrete: '#cfccc3',
  concreteDark: '#a9a8a4',
  floor: '#b9b8b4',
  white: '#f0efe9',
  metal: '#d9e0e8',
  metalDark: '#b3bcc8',
  steel: '#858b96',
  dark: '#4b505b',
  wood: '#b08763',
  woodDark: '#96704f',
  brick: '#8e4b41',
  tan: '#d3bb91',
  yellow: '#e6bd4e',
  red: '#cf5646',
  leaf: '#7f9f58',
  leafDark: '#6a8a4b',
  bark: '#86684f',
} as const

export const GATE = {
  leg: '#33363e',
  white: '#f3f3ef',
  red: '#e0563f',
  yellow: '#f0c945',
  blue: BUILDING.blue,
  green: '#4f9a5b',
} as const

export const BRIDGE = {
  road: '#4f515b',
  sand: { wall: '#c9b9a6', trim: '#d8cab8', pier: '#b09d88' },
  grey: { wall: '#a9abb0', trim: '#bfc1c5', pier: '#8e9097' },
  brown: { deck: '#7a5a44', post: '#8a6a4f', rail: '#a07c5c' },
  pale: { deck: '#a58a68', post: '#b89c78', rail: '#cdb38f' },
} as const
