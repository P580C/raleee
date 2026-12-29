/**
 * Stage Scenery: assets placed in the editor (TrackData.scenery), plus, unless the Stage turns it off, rocks
 * and trees planted along the Road. Everything in one stretch of Road is merged into one mesh, so Scenery
 * costs a draw call per stretch and stretches far from the camera cost nothing. Each solid part becomes an
 * obstacle the car can hit.
 */
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Mesh } from 'three'
import { assetById, type PlaceableAsset } from '../assets/catalogue'
import { acrossRoad, ON_ROAD } from '../assets/onRoad'
import { plant } from '../assets/planting'
import { makeObstacle, type Obstacle } from '../sim/obstacles'
import { groundHeight } from '../sim/ground'
import { makeGroundSample, type SceneryItem, type Track } from '../sim/track'
import { ASSET_MATERIAL } from './assetMesh'

/** Length of Road whose Scenery is drawn as one mesh (m). */
const STRETCH = 250

interface Placement {
  asset: PlaceableAsset
  x: number
  y: number
  z: number
  yaw: number
  /** Height of the ground under a point: legs of an asset on the Road reach down to it (over a valley). */
  ground?: (x: number, z: number) => number
}

/** Many assets as one mesh. */
function mergedMesh(items: Placement[]): Mesh {
  const corners = items.reduce((n, p) => n + p.asset.shape.positions.length, 0)
  const pos = new Float32Array(corners)
  const col = new Float32Array(corners)
  let at = 0
  for (const { asset, x, y, z, yaw, ground } of items) {
    const p = asset.shape.positions
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    col.set(asset.shape.colors, at)
    for (let i = 0; i < p.length; i += 3) {
      // Turned about +y, the same way as makeObstacle.
      const px = x + p[i] * c + p[i + 2] * s
      const pz = z - p[i] * s + p[i + 2] * c
      pos[at++] = px
      pos[at++] = ground && p[i + 1] < 0 ? Math.min(y, ground(px, pz)) + p[i + 1] : y + p[i + 1]
      pos[at++] = pz
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('color', new BufferAttribute(col, 3))
  g.computeVertexNormals()
  const m = new Mesh(g, ASSET_MATERIAL)
  m.castShadow = true
  m.receiveShadow = true
  return m
}

/**
 * Build a Stage's Scenery, or one Free Roam chunk's (`road` is then the whole Road, to keep clear of, and
 * `seed` makes each chunk different).
 */
export function buildScenery(
  track: Track,
  opts: { scenery?: SceneryItem[]; autoScenery?: boolean; road?: Track; seed?: number } = {},
): { group: Group; obstacles: Obstacle[] } {
  const group = new Group()
  const obstacles: Obstacle[] = []
  const stretches = new Map<number, Placement[]>()
  const g = makeGroundSample()
  const under = (x: number, z: number) => groundHeight(track, x, z, g)
  const add = (asset: PlaceableAsset, x: number, z: number, yaw: number) => {
    // Stands on the ground under it: shaped ground, or else the height of the Road nearest to it.
    const y = under(x, z)
    const key = Math.floor(g.s / STRETCH)
    let list = stretches.get(key)
    if (!list) stretches.set(key, (list = []))
    list.push({ asset, x, y, z, yaw, ground: asset.sits === 'road' ? under : undefined })
    for (const s of asset.solids) obstacles.push(makeObstacle(s.outline, s.top, x, y, z, yaw))
  }
  /** Not half over the edge of a step. */
  const level = (x: number, z: number, r: number): boolean => {
    if (!track.ground) return true
    const y = groundHeight(track, x, z, g)
    for (let k = 0; k < 6; k++) if (Math.abs(groundHeight(track, x + Math.cos((k * Math.PI) / 3) * r, z + Math.sin((k * Math.PI) / 3) * r, g) - y) > 0.5) return false
    return true
  }
  const placed: { x: number; z: number; r: number }[] = []
  for (const it of opts.scenery ?? []) {
    const asset = assetById(it.m)
    if (!asset) continue // no longer in the catalogue
    placed.push({ x: it.x, z: it.z, r: asset.radius })
    // A gate stays square across the Road, even if the Road has moved a little since it was placed.
    const at = (asset.sits === 'road' && acrossRoad(track, it.x, it.z, it.r, ON_ROAD)) || it
    add(asset, at.x, at.z, (at.r * Math.PI) / 180)
  }
  if (opts.autoScenery !== false) {
    for (const p of plant(track, { seed: opts.seed, road: opts.road, placed })) {
      const asset = assetById(p.id)!
      if (level(p.x, p.z, asset.radius * 0.7)) add(asset, p.x, p.z, p.yaw)
    }
  }
  for (const items of stretches.values()) group.add(mergedMesh(items))
  return { group, obstacles }
}

/** Free a buildScenery group (its material is shared, and stays). */
export function disposeScenery(group: Group): void {
  for (const m of group.children) (m as Mesh).geometry.dispose()
}

/** Debug view: obstacle outlines as red lines just above the ground. */
export function obstacleLines(obstacles: Obstacle[]): Group {
  const g = new Group()
  const mat = new LineBasicMaterial({ color: '#ff3b30', depthTest: false, transparent: true })
  for (const o of obstacles) {
    const v: number[] = []
    for (let i = 0; i < o.n; i++) v.push(o.pts[i * 2], o.base + 0.15, o.pts[i * 2 + 1])
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(v, 3))
    const line = new LineLoop(geo, mat)
    line.renderOrder = 10
    g.add(line)
  }
  return g
}
