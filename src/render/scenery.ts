/**
 * Stage Scenery: assets placed in the editor (TrackData.scenery), plus, unless the Stage turns it off, rocks
 * and trees planted along the Road. Everything in one stretch of Road is merged into one mesh, so Scenery
 * costs a draw call per stretch and stretches far from the camera cost nothing. Each solid part becomes an
 * obstacle the car can hit.
 */
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Mesh } from 'three'
import { assetById, type PlaceableAsset } from '../assets/catalogue'
import { acrossRoad, fitToRoad, ON_ROAD, type RoadSpot } from '../assets/onRoad'
import { plant } from '../assets/planting'
import { makeObstacle, type Obstacle } from '../sim/obstacles'
import { groundHeight } from '../sim/ground'
import { makeGroundSample, type SceneryItem, type Track } from '../sim/track'
import { planPatrol, SwarmGenerators, MACHINE_RADIUS, type Patrol } from '../sim/swarmGenerator'
import { ASSET_MATERIAL } from './assetMesh'
import { SwarmGeneratorView } from './swarmGeneratorView'

/** Length of Road whose Scenery is drawn as one mesh (m). */
const STRETCH = 250

interface Placement {
  asset: PlaceableAsset
  x: number
  y: number
  z: number
  yaw: number
  /** Its corners in the world, when it is fitted to the Road. */
  fitted?: Float32Array
}

/** Many assets as one mesh. */
function mergedMesh(items: Placement[]): Mesh {
  const corners = items.reduce((n, p) => n + p.asset.shape.positions.length, 0)
  const pos = new Float32Array(corners)
  const col = new Float32Array(corners)
  let at = 0
  for (const { asset, x, y, z, yaw, fitted } of items) {
    const p = asset.shape.positions
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    col.set(asset.shape.colors, at)
    if (fitted) {
      pos.set(fitted, at)
      at += fitted.length
      continue
    }
    for (let i = 0; i < p.length; i += 3) {
      // Turned about +y, the same way as makeObstacle.
      pos[at++] = x + p[i] * c + p[i + 2] * s
      pos[at++] = y + p[i + 1]
      pos[at++] = z - p[i] * s + p[i + 2] * c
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
 * Where a gate or bridge stands on the Road, following it if it has moved a little since. Null for anything
 * else, or when the Road is gone from there.
 */
export function roadSpot(track: Track, asset: PlaceableAsset, it: SceneryItem): RoadSpot | null {
  return asset.sits === 'road' ? acrossRoad(track, it.x, it.z, it.r, ON_ROAD, asset.size[2]) : null
}

/** One gate or bridge as a mesh of its own, in world coordinates (the editor's view of buildScenery's). */
export function roadAssetMesh(track: Track, asset: PlaceableAsset, spot: RoadSpot): Mesh {
  return mergedMesh([{ asset, ...spot, yaw: 0, fitted: fitToRoad(track, asset, spot).positions }])
}

/**
 * The loop of every swarm generator among `items`, in order, clear of the Road, of what is solid, of the
 * Crowds and of each other.
 */
export function planPatrols(track: Track, items: readonly SceneryItem[], solid: readonly Obstacle[], crowd: readonly number[] = []): Map<SceneryItem, Patrol> {
  const out = new Map<SceneryItem, Patrol>()
  const machines = items.filter((it) => assetById(it.m)?.moves)
  if (!machines.length) return out
  const people: number[] = []
  for (let i = 0; i < crowd.length; i += 2) people.push(crowd[i], crowd[i + 1], 1)
  /** Ground each machine needs: where it was placed, then its loop. */
  const taken = new Map(machines.map((it) => [it, [it.x, it.z, MACHINE_RADIUS]]))
  for (const it of machines) {
    const others = machines.flatMap((o) => (o === it ? [] : taken.get(o)!))
    const p = planPatrol(track, it.x, it.z, (it.r * Math.PI) / 180, solid, [...people, ...others])
    for (let i = 0; i < p.route.length; i += 2) taken.get(it)!.push(p.route[i], p.route[i + 1], MACHINE_RADIUS)
    out.set(it, p)
  }
  return out
}

/** What a car (or a machine) can hit of the Scenery placed by hand. */
export function placedObstacles(track: Track, items: readonly SceneryItem[]): Obstacle[] {
  const g = makeGroundSample()
  return items.flatMap((it) => {
    const asset = assetById(it.m)
    if (!asset || asset.moves) return []
    const spot = roadSpot(track, asset, it)
    if (spot) return fitToRoad(track, asset, spot).solids.map((s) => makeObstacle(s.pts, s.top - s.base, 0, s.base, 0, 0))
    const y = groundHeight(track, it.x, it.z, g)
    return asset.solids.map((s) => makeObstacle(s.outline, s.top, it.x, y, it.z, (it.r * Math.PI) / 180))
  })
}

/**
 * Build a Stage's Scenery, or one Free Roam chunk's (`road` is then the whole Road, to keep clear of, and
 * `seed` makes each chunk different).
 */
export function buildScenery(
  track: Track,
  opts: { scenery?: SceneryItem[]; crowd?: number[]; autoScenery?: boolean; road?: Track; seed?: number } = {},
): { group: Group; obstacles: Obstacle[]; swarm: SwarmGeneratorView | null } {
  const group = new Group()
  const obstacles: Obstacle[] = []
  const stretches = new Map<number, Placement[]>()
  const g = makeGroundSample()
  const stretch = (s: number): Placement[] => {
    const key = Math.floor(s / STRETCH)
    let list = stretches.get(key)
    if (!list) stretches.set(key, (list = []))
    return list
  }
  const addToRoad = (asset: PlaceableAsset, spot: RoadSpot) => {
    const { positions, solids } = fitToRoad(track, asset, spot)
    track.query(spot.x, spot.z, -1, g)
    stretch(g.s).push({ asset, ...spot, yaw: 0, fitted: positions })
    for (const s of solids) obstacles.push(makeObstacle(s.pts, s.top - s.base, 0, s.base, 0, 0))
  }
  const add = (asset: PlaceableAsset, x: number, z: number, yaw: number) => {
    // Stands on the ground under it: shaped ground, or else the height of the Road nearest to it.
    const y = groundHeight(track, x, z, g)
    stretch(g.s).push({ asset, x, y, z, yaw })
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
    if (asset.moves) continue
    placed.push({ x: it.x, z: it.z, r: asset.radius })
    const spot = roadSpot(track, asset, it)
    if (spot) addToRoad(asset, spot)
    else add(asset, it.x, it.z, (it.r * Math.PI) / 180)
  }
  // Before anything is planted, so rocks and trees leave the machines' loops clear.
  const patrols = planPatrols(track, opts.scenery ?? [], obstacles, opts.crowd)
  let swarm: SwarmGeneratorView | null = null
  if (patrols.size) {
    for (const [it, p] of patrols) {
      placed.push({ x: it.x, z: it.z, r: MACHINE_RADIUS + 1 })
      for (let i = 0; i < p.route.length; i += 2) placed.push({ x: p.route[i], z: p.route[i + 1], r: MACHINE_RADIUS + 1.5 })
    }
    const asset = assetById([...patrols.keys()][0].m)!
    swarm = new SwarmGeneratorView(asset, new SwarmGenerators([...patrols.values()], asset.solids[0]))
    group.add(...swarm.meshes)
  }
  if (opts.autoScenery !== false) {
    for (const p of plant(track, { seed: opts.seed, road: opts.road, placed })) {
      const asset = assetById(p.id)!
      if (level(p.x, p.z, asset.radius * 0.7)) add(asset, p.x, p.z, p.yaw)
    }
  }
  for (const items of stretches.values()) group.add(mergedMesh(items))
  return { group, obstacles, swarm }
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
