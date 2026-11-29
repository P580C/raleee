/**
 * Menu card pictures of the cars: the real model (body and wheels at the car's own proportions), seen from
 * above at an isometric angle, looking at the front three-quarter. Rendered once per car to a data URL.
 */
import { Box3, DirectionalLight, Group, HemisphereLight, Mesh, OrthographicCamera, Scene, WebGLRenderer } from 'three'
import { carGeometry, type CarDef } from '../cars'
import { buildWheel } from './carModel'

/** Card picture size in CSS pixels (rendered at 2x). */
export const THUMB_W = 150
export const THUMB_H = 84

let renderer: WebGLRenderer | null = null
const thumbs = new Map<string, Promise<string>>()

function carObject(car: CarDef): Group {
  const g = new Group()
  // Shells and wheels are built at 1x (the game draws them at 2x).
  const geo = carGeometry(car)
  const zf = geo.cgToFront / 2
  const zr = -geo.cgToRear / 2
  const r = geo.wheelRadius / 2
  const hx = geo.trackWidth / 4
  g.add(car.buildShell(zf, zr, r))
  for (const [x, z] of [[hx, zf], [-hx, zf], [hx, zr], [-hx, zr]]) {
    const w = buildWheel(r, 0.26, x > 0 ? 1 : -1, car.wheel)
    w.position.set(x, r, z)
    if (z === zf) w.rotation.y = 0.25 // front wheels turned a little, like a parked car
    g.add(w)
  }
  return g
}

/** The car's menu picture as a data URL. */
export function carThumb(car: CarDef): Promise<string> {
  let p = thumbs.get(car.id)
  if (!p) {
    p = Promise.resolve().then(() => {
      const w = THUMB_W * 2
      const h = THUMB_H * 2
      renderer ??= new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
      renderer.setPixelRatio(1)
      renderer.setSize(w, h, false)
      const scene = new Scene()
      scene.add(new HemisphereLight('#ffffff', '#b9b6c8', 2.0))
      const sun = new DirectionalLight('#ffffff', 2.6)
      sun.position.set(1.5, 3, 2)
      scene.add(sun)
      const obj = carObject(car)
      scene.add(obj)
      // Front three-quarter from above: the car faces +z, the camera sits ahead and to its left.
      const yaw = Math.PI / 4
      const pitch = (32 * Math.PI) / 180
      const cam = new OrthographicCamera(-1, 1, 1, -1, -100, 100)
      cam.position.set(Math.sin(yaw) * Math.cos(pitch) * 10, Math.sin(pitch) * 10, Math.cos(yaw) * Math.cos(pitch) * 10)
      cam.lookAt(0, 0, 0)
      cam.updateMatrixWorld()
      // Fit the car's bounds in view (in camera space), with a little margin.
      obj.updateMatrixWorld(true)
      const box = new Box3().setFromObject(obj).applyMatrix4(cam.matrixWorldInverse)
      const cx = (box.min.x + box.max.x) / 2
      const cy = (box.min.y + box.max.y) / 2
      const aspect = w / h
      const half = Math.max((box.max.x - box.min.x) / aspect, box.max.y - box.min.y) * 0.54
      cam.left = cx - half * aspect
      cam.right = cx + half * aspect
      cam.top = cy + half
      cam.bottom = cy - half
      cam.updateProjectionMatrix()
      renderer.render(scene, cam)
      const url = renderer.domElement.toDataURL()
      obj.traverse((o) => {
        if (o instanceof Mesh) o.geometry.dispose()
      })
      return url
    })
    thumbs.set(car.id, p)
  }
  return p
}
