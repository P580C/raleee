/** The colours assets share, after reference/map.jpg. */
export const PALETTE = {
  bark: '#7a5a44',
  deadWood: '#8a6a55',
  pine: '#2f6b57',
  olive: '#7d7a52',
  leaf: '#7fb04a',
  autumn: '#d08a3c',
  snow: '#eef3fb',
} as const

/** Rock colours: cut sides, and the paler tops the light has bleached. Red matches the cut hillsides. */
export const ROCK = {
  red: { side: '#a9583f', top: '#c98a6c' },
  grey: { side: '#7f838c', top: '#a6a9ae' },
  sand: { side: '#d29660', top: '#e6b683' },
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

export const GATE = {
  leg: '#33363e',
  white: '#f3f3ef',
  red: '#e0563f',
  yellow: '#f0c945',
  blue: BUILDING.blue,
  green: '#4f9a5b',
} as const
