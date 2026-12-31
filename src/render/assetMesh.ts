/** Catalogue assets as three.js objects: one mesh each, all sharing one material. */
import { BufferAttribute, BufferGeometry, DirectionalLight, HemisphereLight, Mesh, OrthographicCamera, Scene, WebGLRenderer } from 'three'
import type { Asset, PlaceableAsset } from '../assets/catalogue'
import { matte } from './materials'

/** Every asset's material: matte, coloured per face. */
export const ASSET_MATERIAL = matte({ vertexColors: true })

/** Machines are clean and new, so they catch the light. */
export const MACHINE_MATERIAL = matte({ vertexColors: true, roughness: 0.38 })
const materialOf = (a: Asset) => (a.group === 'machines' ? MACHINE_MATERIAL : ASSET_MATERIAL)

export function assetGeometry(a: Pick<Asset, 'shape'>): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(a.shape.positions, 3))
  g.setAttribute('color', new BufferAttribute(a.shape.colors, 3))
  g.computeVertexNormals()
  return g
}

export function assetMesh(a: Asset): Mesh {
  const m = new Mesh(assetGeometry(a), materialOf(a))
  m.castShadow = true
  m.receiveShadow = true
  return m
}

const shared = new Map<string, BufferGeometry>()

/** One copy of a catalogue asset, sharing its geometry with every other copy (so don't dispose it). */
export function catalogueMesh(a: PlaceableAsset): Mesh {
  let g = shared.get(a.entry.id)
  if (!g) shared.set(a.entry.id, (g = assetGeometry(a)))
  const m = new Mesh(g, materialOf(a))
  m.castShadow = true
  m.receiveShadow = true
  return m
}

const SIZE = 128
let renderer: WebGLRenderer | null = null

/** A small picture of the asset from the game's camera angle, as a data URL. */
export function assetThumb(a: Asset): string {
  renderer ??= new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(SIZE, SIZE, false)
  const scene = new Scene()
  scene.add(new HemisphereLight('#ffffff', '#b9b6c8', 2.2))
  const sun = new DirectionalLight('#ffffff', 2.4)
  sun.position.set(-1, 2, 1.5)
  scene.add(sun)
  const mesh = assetMesh(a)
  scene.add(mesh)
  const [x, , z] = a.size
  // Show a bridge's supports too; feet that only reach into the ground don't matter.
  const y = a.size[1] - a.low
  mesh.position.y = -a.low
  const pitch = (35 * Math.PI) / 180
  // The picture must hold the footprint seen at an angle, and the height above it.
  const wide = Math.hypot(x, z)
  const half = Math.max(wide, wide * Math.sin(pitch) + y * Math.cos(pitch)) * 0.52
  const cam = new OrthographicCamera(-half, half, half, -half, -1000, 1000)
  const flat = Math.cos(pitch) * Math.SQRT1_2
  cam.position.set(flat, y / 2 + Math.sin(pitch), flat)
  cam.lookAt(0, y / 2, 0)
  renderer.render(scene, cam)
  mesh.geometry.dispose()
  return renderer.domElement.toDataURL()
}
