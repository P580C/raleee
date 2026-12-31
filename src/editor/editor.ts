/**
 * Stage editor, seen through the game's own isometric camera. A toolbar picks what dragging does:
 *
 * DRAW: drag a line and the Road follows it (src/sim/drawRoad.ts picks the pieces), on from the arrow or from
 * where you start on the Road, replacing what came after. Tap the Road to move the arrow.
 *
 * ELEVATION: drag the Road up or down a level at a time; the Road either side becomes ramps.
 * SURFACE: paint tarmac, dirt or sand along the Road.
 * ROUNDABOUT: press on the Road to see one there, slide it along, let go to place it. Tap one to take it away
 * (all three in src/sim/roadEdit.ts).
 *
 * GROUND: brush the ground beside the Road up or down a level at a time, or flat again (src/sim/ground.ts). Each
 * stroke moves the ground it covers by one step, and never moves the Road.
 *
 * CROWD: paint people on or beside the Road, or rub them out (src/sim/crowd.ts). In a race they scatter.
 *
 * SCENERY: place assets from the catalogue (src/assets/catalogue.json). Tap one to drop it in the middle of the view; tap a
 * placed model to select it, drag it to move it, rotate, duplicate or delete it.
 *
 * Dragging anything else, or with no tool picked, pans; so do two fingers and the right mouse button. Pinch or
 * scroll to zoom. The Road is still a list of pieces, but the player never sees them. Every change is saved to
 * the player's stages at once.
 */
import { ConeGeometry, Group, Line, LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, Plane, Raycaster, Vector2, Vector3, type Scene, BufferGeometry, Float32BufferAttribute } from 'three'
import type { CameraRig } from '../render/cameraRig'
import { SCREEN_UP } from '../render/cameraRig'
import type { Lighting } from '../render/lighting'
import { assetById, CATALOGUE } from '../assets/catalogue'
import { GROUPS, type Group as AssetGroup } from '../assets/recipe'
import { acrossRoad } from '../assets/onRoad'
import { assetThumb, catalogueMesh } from '../render/assetMesh'
import { CrowdView } from '../render/crowdView'
import { disposeScenery, placedObstacles, planPatrols, roadAssetMesh, roadSpot } from '../render/scenery'
import { buildRoadOverlay, buildTrackView, disposeGroup } from '../render/trackView'
import { drawRoad, type DrawnRoad } from '../sim/drawRoad'
import {
  findOverlaps,
  layoutPieces,
  LEVEL,
  PIECES,
  piecesToTrackData,
  type Piece,
  type PieceLayout,
  type PieceTrackData,
} from '../sim/pieces'
import { jointHeights, liftRoad, paintRoad, pieceNear, removeRoundabout, rotateStage, stampRoundabout, type Stamp } from '../sim/roadEdit'
import { eraseCrowd, MOST_PEOPLE, paintCrowd, readCrowd } from '../sim/crowd'
import { cellsUnder, groundHeight, MAX_LEVEL, readGround, shapeGround, type GroundOp } from '../sim/ground'
import { makeGroundSample, roadSurface, SURFACES, Track, type SceneryItem, type SurfaceName } from '../sim/track'
import { deleteUserTrack, findTrack, isPieceTrack, listTracks, saveUserTrack } from '../tracks/registry'
import { escapeHtml } from '../ui/menu'

export interface EditorHost {
  scene: Scene
  rig: CameraRig
  lighting: Lighting
  canvas: HTMLCanvasElement
  /** Leave the editor (back to the menu); `trackId` is the stage being edited, if it was saved. */
  exit(trackId: string | null): void
  /** Test-drive the stage. */
  test(trackId: string): void
}

const ISO = Math.SQRT1_2
const SIN_PITCH = Math.sin((35 * Math.PI) / 180)
const SEL_COLOR = '#efe27c'
const BAD_COLOR = '#e0563f'
/** The Road that a drawn line will become, and the line itself. */
const DRAW_COLOR = '#53555e'
const LINE_COLOR = '#e0563f'
/** Snap steps for scenery: position (m) and turn (degrees). */
const SNAP_POS = 1
const SNAP_ROT = 15

/** The toolbar. With no tool picked, dragging moves the view. */
type Tool = 'draw' | 'lift' | 'paint' | 'stamp' | 'ground' | 'crowd' | 'scenery'
const TOOLS: { id: Tool; label: string }[] = [
  { id: 'draw', label: 'DRAW' },
  { id: 'lift', label: 'ELEVATION' },
  { id: 'paint', label: 'SURFACE' },
  { id: 'stamp', label: 'ROUNDABOUT' },
  { id: 'ground', label: 'GROUND' },
  { id: 'crowd', label: 'CROWD' },
  { id: 'scenery', label: 'SCENERY' },
]
/** Ground brush: what it does, and how wide it is (radius, m). */
const GROUND_OPS: { id: GroundOp; label: string }[] = [
  { id: 'lift', label: 'LIFT' },
  { id: 'push', label: 'PUSH' },
  { id: 'flatten', label: 'FLATTEN' },
]
const GROUND_SIZES = [
  { r: 5, label: 'SMALL' },
  { r: 12, label: 'MEDIUM' },
  { r: 24, label: 'LARGE' },
]
/** Crowd brush: what it does, and how wide it is (radius, m). */
type CrowdOp = 'paint' | 'erase'
const CROWD_OPS: { id: CrowdOp; label: string }[] = [
  { id: 'paint', label: 'PAINT' },
  { id: 'erase', label: 'RUB OUT' },
]
const CROWD_SIZES = [
  { r: 3, label: 'SMALL' },
  { r: 6, label: 'MEDIUM' },
  { r: 10, label: 'LARGE' },
]
/** Elevation: how many pieces either side rise with the one you drag. */
const SPREADS = [
  { n: 0, label: 'NARROW' },
  { n: 1, label: 'MEDIUM' },
  { n: 3, label: 'WIDE' },
]
/** Surface brush: how far it paints either side of the pointer, along the Road (m). */
const BRUSH = 6
/** Screen pixels per level when dragging the Road up, at least (zoomed out, a level is only a few). */
const MIN_LEVEL_PX = 14
const COS_PITCH = Math.cos((35 * Math.PI) / 180)
const UP_COLOR = '#f0b429'
const DOWN_COLOR = '#4f8fd9'

/** Resolve inherited surfaces so every piece carries its own (editing one piece then changes only it). */
function explicitSurfaces(pieces: Piece[]): Piece[] {
  let cur: SurfaceName = 'tarmac'
  return pieces.map((p) => {
    cur = roadSurface(p.surface) ?? cur
    const out: Piece = { ...p, surface: cur }
    delete out.paint
    if (Array.isArray(p.paint) && p.paint.length && p.k !== 'roundabout') {
      out.paint = p.paint.map((x) => roadSurface(x) ?? cur)
      cur = out.paint[out.paint.length - 1]
    }
    return out
  })
}

function newStageName(): string {
  const mine = listTracks().filter((t) => !t.builtIn).length
  return `My Stage ${mine + 1}`
}

const snap = (v: number, step: number) => Math.round(v / step) * step
const wrapDeg = (d: number) => ((d % 360) + 360) % 360

export class Editor {
  readonly focus = new Vector3()
  private readonly el: HTMLDivElement
  private readonly nameEl: HTMLInputElement
  private readonly infoEl: HTMLDivElement
  private readonly toolsEl: HTMLDivElement
  private readonly gridEl: HTMLDivElement
  private readonly attrsEl: HTMLDivElement
  private readonly moreEl: HTMLDivElement
  private readonly group = new Group()
  private readonly sceneryGroup = new Group()
  private readonly marker: Mesh
  private readonly ring: LineLoop
  /** Where the selected machine will drive, and whether it has no room to. */
  private readonly route = new LineLoop(new BufferGeometry(), new LineBasicMaterial({ color: '#f0672a', depthTest: false, transparent: true }))
  private stuck = false
  private data: PieceTrackData = { format: 'pieces', name: '', heading: 225, pieces: [] }
  private id: string | null = null
  private tool: Tool | null = 'draw'
  private sel = -1
  private surface: SurfaceName = 'tarmac'
  private track: Track | null = null
  private layout: PieceLayout | null = null
  private overlaps = new Set<number>()
  private undoStack: string[] = []
  private zoom = 0.3
  private active = false
  // Scenery
  /** The kind of Scenery the tray shows. */
  private trayGroup: AssetGroup | 'all' = 'all'
  private readonly thumbs = new Map<string, string>()
  private scSel = -1
  private snapOn = true
  private itemObjs: Group[] = []
  private drag: { idx: number; ox: number; oz: number; moved: boolean } | null = null
  // Drawing
  private spread = 1
  private groundOp: GroundOp = 'lift'
  private groundSize = 12
  private crowdOp: CrowdOp = 'paint'
  private crowdSize = 3
  /** Everyone painted so far, standing where they were put. */
  private crowdView: CrowdView | null = null
  /** The brush's outline on the ground. */
  private readonly brush: LineLoop
  /** Painting or lifting under way: the Stage as it was, and what the pointer has hold of. */
  private edit:
    | { kind: 'paint'; before: string; s: number; changed: boolean }
    | { kind: 'lift'; before: string; pieces: string; piece: number; y: number; levels: number }
    | {
        kind: 'stamp'
        before: string
        /** The Stage without the new roundabout: the pointer is followed along this Road, which stays still. */
        data: PieceTrackData
        layout: PieceLayout
        track: Track
        /** Where the pointer is along it (null: off the Road, so nothing is placed). */
        s: number | null
        /** Taking one away instead of placing one. */
        remove: boolean
        stamp: Stamp | null
      }
    | {
        kind: 'ground'
        before: string
        /** The Stage as it was: what each cell moves from. */
        track: Track
        /** Height the brush slides along (m), so the ground moving under it doesn't throw it off. */
        h: number
        x: number
        z: number
        /** Cells this stroke has moved, once each. */
        done: Set<number>
        changed: boolean
      }
    | { kind: 'crowd'; before: string; x: number; z: number; changed: boolean }
    | null = null
  /** The Road has changed under the pointer and needs drawing again. */
  private stale = false
  private nextDraw = 0
  /** The line being drawn: x, z pairs on the ground, the Stage as it was, and the pieces it makes so far. */
  private stroke: { line: number[]; before: string; kept: number[][]; road: DrawnRoad | null; dirty: boolean; nextAt: number } | null = null
  private readonly preview = new Group()
  /** The pointer using a tool on the Road (-1: none, dragging pans). */
  private penId = -1
  // Pointer
  private readonly ptrs = new Map<number, { x: number; y: number; sx: number; sy: number }>()
  private pinch = 0
  private readonly ray = new Raycaster()
  private readonly ndc = new Vector2()
  private readonly plane = new Plane(new Vector3(0, 1, 0), 0)
  private readonly hit = new Vector3()
  private readonly gs = makeGroundSample()
  private hitHeight = 0

  constructor(
    parent: HTMLElement,
    private readonly host: EditorHost,
  ) {
    const el = document.createElement('div')
    el.className = 'ed'
    el.style.display = 'none'
    el.innerHTML = `
      <div class="ed-top">
        <button data-a="back">◀ MENU</button>
        <input class="ed-name" maxlength="24" spellcheck="false" />
        <button data-a="test" class="hot">DRIVE ▶</button>
      </div>
      <div class="ed-tools"></div>
      <div class="ed-more" style="display:none">
        <button data-a="rotate">ROTATE STAGE ⟳</button>
        <button data-a="new">NEW STAGE</button>
        <button data-a="export">COPY JSON</button>
        <button data-a="import">PASTE JSON</button>
        <button data-a="remove" class="danger">DELETE STAGE</button>
      </div>
      <div class="ed-bottom">
        <div class="ed-tabs">
          ${TOOLS.map((t) => `<button data-a="tool" data-v="${t.id}">${t.label}</button>`).join('')}
        </div>
        <div class="ed-info"></div>
        <div class="ed-attrs"></div>
        <div class="ed-grid"></div>
      </div>`
    parent.appendChild(el)
    this.el = el
    this.nameEl = el.querySelector('.ed-name')!
    this.infoEl = el.querySelector('.ed-info')!
    this.toolsEl = el.querySelector('.ed-tools')!
    this.gridEl = el.querySelector('.ed-grid')!
    this.attrsEl = el.querySelector('.ed-attrs')!
    this.moreEl = el.querySelector('.ed-more')!

    el.addEventListener('click', (e) => {
      const b = (e.target as Element).closest('button[data-a]') as HTMLButtonElement | null
      if (b && !b.disabled) this.action(b.dataset.a!, b.dataset.v)
    })
    this.nameEl.addEventListener('input', () => {
      this.cancelStroke()
      this.data.name = this.nameEl.value.trim() || 'Untitled'
      this.persist()
    })
    // The grids scroll on touch.
    el.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true })

    this.marker = new Mesh(new ConeGeometry(2.2, 5, 4), new MeshBasicMaterial({ color: BAD_COLOR, depthTest: false, transparent: true, opacity: 0.9 }))
    this.marker.renderOrder = 5
    this.route.renderOrder = 10
    this.route.frustumCulled = false
    const ringPts: number[] = []
    for (let k = 0; k < 48; k++) ringPts.push(Math.cos((k / 48) * Math.PI * 2), 0, Math.sin((k / 48) * Math.PI * 2))
    const ringGeo = new BufferGeometry()
    ringGeo.setAttribute('position', new Float32BufferAttribute(ringPts, 3))
    this.ring = new LineLoop(ringGeo, new LineBasicMaterial({ color: SEL_COLOR, depthTest: false, transparent: true }))
    this.ring.renderOrder = 6
    this.brush = new LineLoop(ringGeo, new LineBasicMaterial({ color: LINE_COLOR, depthTest: false, transparent: true }))
    this.brush.renderOrder = 6
    this.brush.visible = false

    const c = host.canvas
    c.addEventListener('pointerdown', (e) => this.down(e))
    c.addEventListener('pointermove', (e) => this.move(e))
    c.addEventListener('pointerup', (e) => this.up(e))
    c.addEventListener('pointercancel', (e) => this.up(e))
    c.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return
        e.preventDefault()
        this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.0015))
      },
      { passive: false },
    )
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.target instanceof HTMLInputElement) return
      if (this.stroke || this.edit) {
        // Mid-drag, Escape drops the change and nothing else may touch the Stage.
        if (e.key === 'Escape') this.cancelStroke()
        return
      }
      if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey)) this.action('undo')
      else if (e.key === 'Delete' || e.key === 'Backspace') this.action('del')
      else if (this.tool === 'scenery' && (e.key === 'q' || e.key === 'Q')) this.action('turn', '-1')
      else if (this.tool === 'scenery' && (e.key === 'e' || e.key === 'E')) this.action('turn', '1')
    })
  }

  get isOpen(): boolean {
    return this.active
  }

  /** Open on a stage: one of the player's (edited in place), a built-in piece stage (edited as a copy), or new. */
  open(trackId: string | null): void {
    const entry = trackId ? findTrack(trackId) : undefined
    if (entry && isPieceTrack(entry.source)) {
      const src = entry.source
      this.data = {
        ...src,
        name: entry.builtIn ? `${src.name} copy` : src.name,
        pieces: explicitSurfaces(src.pieces),
        scenery: (src.scenery ?? []).map((s) => ({ ...s })),
      }
      this.id = entry.builtIn ? null : entry.id
    } else {
      this.data = { format: 'pieces', name: newStageName(), heading: 225, pieces: [], scenery: [] }
      this.id = null
    }
    this.sel = this.data.pieces.length - 1
    this.scSel = -1
    this.surface = roadSurface(this.data.pieces.at(-1)?.surface) ?? 'tarmac'
    this.undoStack = []
    this.tool = 'draw'
    this.nameEl.value = this.data.name
    this.active = true
    this.el.style.display = ''
    this.moreEl.style.display = 'none'
    this.host.scene.add(this.group, this.sceneryGroup)
    // Zoomed out, the stage spans far more depth than the race camera's near/far planes allow.
    const cam = this.host.rig.camera
    cam.near = -3000
    cam.far = 3000
    cam.updateProjectionMatrix()
    this.rebuild()
    this.fit()
  }

  close(): void {
    this.cancelStroke()
    this.active = false
    this.drag = null
    this.ptrs.clear()
    this.el.style.display = 'none'
    this.host.scene.remove(this.group, this.sceneryGroup)
    this.clearGroup()
    this.clearCrowd()
    for (const obj of this.itemObjs) if (obj.userData.fitted) disposeScenery(obj)
    this.sceneryGroup.clear()
    this.itemObjs = []
    const cam = this.host.rig.camera
    cam.zoom = 1
    cam.near = 10
    cam.far = 600
    cam.updateProjectionMatrix()
  }

  /** Per frame: hold the camera on the editor's focus point. */
  update(): void {
    const cam = this.host.rig.camera
    if (cam.zoom !== this.zoom) {
      cam.zoom = this.zoom
      cam.updateProjectionMatrix()
    }
    this.host.rig.snap(this.focus.x, this.focus.y, this.focus.z)
    this.updatePreview()
  }

  // ── Editing ──────────────────────────────────────────

  private get items(): SceneryItem[] {
    return (this.data.scenery ??= [])
  }

  private get selItem(): SceneryItem | null {
    return this.items[this.scSel] ?? null
  }

  private action(a: string, v?: string): void {
    // A button pressed with another finger mid-stroke: the stroke is off.
    this.cancelStroke()
    switch (a) {

      case 'back':
        this.host.exit(this.id)
        return
      case 'test':
        if (!this.data.pieces.length) {
          this.flash('Add some pieces first')
          return
        }
        this.persist()
        this.host.test(this.id!)
        return
      case 'tool':
        // Tapping the tool in use puts it down.
        this.tool = this.tool === v ? null : (v as Tool)
        this.drag = null
        this.rebuild()
        return
      case 'spread':
        this.spread = Number(v)
        this.renderBar()
        return
      case 'groundOp':
        this.groundOp = v as GroundOp
        this.renderBar()
        return
      case 'groundSize':
        this.groundSize = Number(v)
        this.renderBar()
        return
      case 'crowdOp':
        this.crowdOp = v as CrowdOp
        this.renderBar()
        return
      case 'crowdSize':
        this.crowdSize = Number(v)
        this.renderBar()
        return
      case 'trim':
        if (this.sel >= this.data.pieces.length - 1) return
        this.change(() => (this.data.pieces = this.data.pieces.slice(0, this.sel + 1)))
        return
      case 'surface':
        this.surface = v as SurfaceName
        this.renderBar()
        return
      case 'del':
        if (this.tool !== 'scenery' || this.scSel < 0) return
        this.change(() => {
          this.items.splice(this.scSel, 1)
          this.scSel = -1
        })
        return
      case 'place': {
        const def = CATALOGUE.find((d) => d.id === v)
        if (!def) return
        const s = this.snapOn ? SNAP_POS : 0.01
        const c = this.host.canvas
        // The middle of what shows between the bars at the top and the panel.
        const y = (this.toolsEl.getBoundingClientRect().bottom + this.gridEl.parentElement!.getBoundingClientRect().top) / 2
        const at = this.screenToGround(c.clientWidth / 2, y) ? this.hit : this.focus
        this.change(() => {
          const it = { m: def.id, x: snap(at.x, s), z: snap(at.z, s), r: 0 }
          if (this.onRoad(it)) it.r = NaN // facing the cars coming
          this.toRoad(it)
          this.items.push(it)
          this.scSel = this.items.length - 1
        })
        return
      }
      case 'turn': {
        const it = this.selItem
        if (!it) {
          this.flash('Select a model to turn it')
          return
        }
        this.change(() => (it.r = wrapDeg(this.onRoad(it) ? it.r + 180 : snap(it.r + Number(v) * SNAP_ROT, this.snapOn ? SNAP_ROT : 1))))
        return
      }
      case 'dup': {
        const it = this.selItem
        if (!it) return
        const a = assetById(it.m)
        // Machines need room to drive between them.
        const r = (a?.radius ?? 5) * (a?.moves ? 1.6 : 1)
        const s = this.snapOn ? SNAP_POS : 0.01
        this.change(() => {
          const copy = { ...it, x: snap(it.x + r, s), z: snap(it.z + r, s) }
          this.toRoad(copy)
          this.items.push(copy)
          this.scSel = this.items.length - 1
        })
        return
      }
      case 'snap':
        this.snapOn = !this.snapOn
        this.renderBar()
        return
      case 'tray':
        this.trayGroup = v as AssetGroup | 'all'
        this.renderBar()
        this.gridEl.scrollTo(0, 0)
        return
      case 'auto':
        this.change(() => (this.data.autoScenery = this.data.autoScenery === false))
        return
      case 'undo': {
        const prev = this.undoStack.pop()
        if (!prev) return
        const st = JSON.parse(prev) as { data: PieceTrackData; sel: number; scSel: number }
        this.data = st.data
        this.sel = st.sel
        this.scSel = st.scSel
        this.nameEl.value = this.data.name
        this.persist()
        this.rebuild()
        return
      }
      case 'fit':
        this.fit()
        return
      case 'rotate':
        this.moreEl.style.display = 'none'
        this.change(() => (this.data = rotateStage(this.data)))
        this.fit()
        return
      case 'more':
        this.moreEl.style.display = this.moreEl.style.display === 'none' ? '' : 'none'
        return
      case 'new':
        this.moreEl.style.display = 'none'
        this.open(null)
        return
      case 'export': {
        this.moreEl.style.display = 'none'
        const json = JSON.stringify(this.data)
        navigator.clipboard?.writeText(json).then(
          () => this.flash('Stage copied as JSON'),
          () => window.prompt('Copy this stage:', json),
        ) ?? window.prompt('Copy this stage:', json)
        return
      }
      case 'import': {
        this.moreEl.style.display = 'none'
        const raw = window.prompt('Paste a stage (JSON):')
        if (!raw) return
        try {
          const d = JSON.parse(raw) as PieceTrackData
          if (d.format !== 'pieces' || !Array.isArray(d.pieces) || d.pieces.some((p) => !PIECES[p.k])) throw new Error('not a stage')
          const scenery = Array.isArray(d.scenery)
            ? d.scenery.filter((s) => s && typeof s.m === 'string' && isFinite(s.x) && isFinite(s.z)).map((s) => ({ m: s.m, x: +s.x, z: +s.z, r: +s.r || 0 }))
            : []
          const ground = readGround(d.ground)
          const crowd = readCrowd(d.crowd)
          this.change(() => {
            this.data = {
              format: 'pieces',
              name: d.name || 'Imported',
              heading: Number(d.heading) || 225,
              pieces: explicitSurfaces(d.pieces),
              scenery,
              ...(ground ? { ground } : {}),
              ...(crowd ? { crowd } : {}),
              ...(d.autoScenery === false ? { autoScenery: false } : {}),
            }
            this.sel = this.data.pieces.length - 1
            this.scSel = -1
          })
          this.nameEl.value = this.data.name
          this.fit()
        } catch {
          this.flash("That isn't a stage")
        }
        return
      }
      case 'remove':
        this.moreEl.style.display = 'none'
        if (this.id && window.confirm(`Delete "${this.data.name}"?`)) {
          deleteUserTrack(this.id)
          this.id = null
          this.host.exit(null)
        } else if (!this.id) this.host.exit(null)
        return
    }
  }

  /** Snapshot for undo (call before changing anything). */
  private pushUndo(): void {
    this.pushSnapshot(JSON.stringify({ data: this.data, sel: this.sel, scSel: this.scSel }))
  }

  private pushSnapshot(s: string): void {
    this.undoStack.push(s)
    if (this.undoStack.length > 200) this.undoStack.shift()
  }

  /** Apply an edit with undo, save and redraw. */
  private change(fn: () => void): void {
    this.pushUndo()
    fn()
    this.persist()
    this.rebuild()
  }

  /** Save to the player's stages (once it has something in it). */
  private persist(): void {
    if (!this.data.pieces.length && !this.items.length && !this.id) return
    this.id = saveUserTrack(this.id, this.data)
  }

  // ── Drawing the Road ─────────────────────────────────

  /** Start a line at a screen point. The Road after the selected piece makes way for it. */
  private startStroke(x: number, y: number): void {
    const before = JSON.stringify({ data: this.data, sel: this.sel, scSel: this.scSel })
    // Starting on the Road draws on from there; starting anywhere else, from the arrow.
    const s = this.roadAt(x, y)
    if (s !== null) this.sel = this.jointNear(s)
    this.data.pieces = this.data.pieces.slice(0, this.sel + 1)
    this.rebuild()
    const L = this.layout!
    this.stroke = { line: [], before, kept: [L.leadPts, ...L.piecePts], road: null, dirty: false, nextAt: 0 }
    this.group.add(this.preview)
    this.extendStroke(x, y)
  }

  private extendStroke(x: number, y: number): void {
    const st = this.stroke
    if (!st || !this.screenToGround(x, y)) return
    if (!st.line.length) {
      // A line begun just short of the arrow would double back to it: skip to where it passes the arrow.
      const L = this.layout!
      const at = this.sel >= 0 ? L.ends[this.sel] : L.start
      const h = (at.deg * Math.PI) / 180
      const dx = this.hit.x - at.x
      const dz = this.hit.z - at.z
      if (Math.hypot(dx, dz) < 60 && dx * Math.sin(h) + dz * Math.cos(h) < 0) return
    }
    st.line.push(this.hit.x, this.hit.z)
    st.dirty = true
  }

  private fitStroke(): DrawnRoad {
    const st = this.stroke!
    const L = this.layout!
    const start = this.sel >= 0 ? L.ends[this.sel] : L.start
    return drawRoad(start, st.line, { surface: this.surface, width: this.track!.width, kept: st.kept })
  }

  /** Per frame while drawing: show the Road the line makes so far. Long lines on slow phones skip frames. */
  private updatePreview(): void {
    if (this.stale) this.redrawEdit()
    const st = this.stroke
    if (!st || !st.dirty) return
    const t0 = performance.now()
    if (t0 < st.nextAt) return
    st.dirty = false
    st.road = this.fitStroke()
    this.clearPreview()
    const pts: number[] = []
    const y = (this.sel >= 0 ? this.layout!.ends[this.sel].e : 0) + 0.6
    for (let i = 0; i < st.line.length; i += 2) pts.push(st.line[i], y, st.line[i + 1])
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(pts, 3))
    const line = new Line(geo, new LineBasicMaterial({ color: LINE_COLOR, depthTest: false, transparent: true }))
    line.renderOrder = 6
    line.frustumCulled = false
    this.preview.add(line)
    if (st.road.pieces.length) {
      const data = { ...this.data, pieces: [...this.data.pieces, ...st.road.pieces] }
      const lay = layoutPieces(data)
      const t = new Track(piecesToTrackData(data))
      const from = this.sampleAt(t, lay.pieceS[this.data.pieces.length])
      this.preview.add(buildRoadOverlay(t, from, this.sampleAt(t, lay.pieceS.at(-1)!), DRAW_COLOR, 0.8))
    }
    const t1 = performance.now()
    st.nextAt = t1 + (t1 - t0) * 2
  }

  private clearPreview(): void {
    for (const c of [...this.preview.children]) {
      this.preview.remove(c)
      disposeGroup(c)
    }
  }

  /** Put the Stage back as it was before the drag. */
  private cancelStroke(): void {
    const st = this.stroke ?? this.edit
    if (!st) return
    this.stroke = null
    this.edit = null
    this.stale = false
    this.clearPreview()
    const was = JSON.parse(st.before) as { data: PieceTrackData; sel: number; scSel: number }
    this.data = was.data
    this.sel = was.sel
    this.rebuild()
  }

  /** Let go: the Road shown becomes ordinary pieces, as one step to undo. */
  private endStroke(): void {
    const st = this.stroke
    if (!st) return
    const road = this.fitStroke()
    if (!road.pieces.length) {
      this.cancelStroke()
      this.flash(road.blocked ? "Road can't cross itself" : 'Draw a longer line')
      return
    }
    this.stroke = null
    this.clearPreview()
    this.pushSnapshot(st.before)
    this.data.pieces.push(...road.pieces)
    this.sel = this.data.pieces.length - 1
    this.persist()
    this.rebuild()
    if (road.blocked) this.flash("Road can't cross itself")
  }

  // ── Painting and lifting the Road ────────────────────

  /** Distance along the Road under a screen point, or null off the Road. */
  private roadAt(x: number, y: number): number | null {
    if (!this.data.pieces.length || !this.screenToGround(x, y) || this.gs.offDist > 4) return null
    return this.gs.s
  }

  private startEdit(kind: 'paint' | 'lift', y: number, s: number): void {
    const before = JSON.stringify({ data: this.data, sel: this.sel, scSel: this.scSel })
    if (kind === 'paint') {
      this.edit = { kind, before, s, changed: false }
      this.paintTo(s)
    } else {
      this.edit = { kind, before, pieces: JSON.stringify(this.data.pieces), piece: pieceNear(this.layout!, this.data.pieces.length, s), y, levels: 0 }
      this.stale = true
    }
  }

  /** Hold a roundabout over the Road under a screen point, or take hold of one already there. */
  private startStamp(x: number, y: number): boolean {
    if (!this.data.pieces.length || !this.screenToGround(x, y)) return false
    const { x: hx, z: hz } = this.hit
    const layout = this.layout!
    const ring = layout.junctions.findIndex((j) => Math.hypot(j.x - hx, j.z - hz) < j.ring + this.track!.width)
    const s = this.roadAt(x, y)
    if (ring < 0 && s === null) return false
    const before = JSON.stringify({ data: this.data, sel: this.sel, scSel: this.scSel })
    this.edit = { kind: 'stamp', before, data: this.data, layout, track: this.track!, s, remove: ring >= 0, stamp: null }
    if (ring >= 0) {
      const at = this.data.pieces.map((p, i) => (p.k === 'roundabout' ? i : -1)).filter((i) => i >= 0)[ring]
      this.data = { ...this.data, pieces: removeRoundabout(this.data.pieces, at) }
    }
    this.stale = true
    return true
  }

  /** Work out where the roundabout goes for the pointer's latest position. */
  private fitStamp(): void {
    const ed = this.edit
    if (ed?.kind !== 'stamp' || ed.remove) return
    ed.stamp = ed.s === null ? null : stampRoundabout(ed.data, ed.layout, ed.track.width, ed.s)
    this.data = ed.stamp ? { ...ed.data, pieces: ed.stamp.pieces } : ed.data
  }

  /** Start brushing the ground under a screen point. */
  private startGround(x: number, y: number): boolean {
    if (!this.track || !this.screenToGround(x, y)) return false
    const before = JSON.stringify({ data: this.data, sel: this.sel, scSel: this.scSel })
    this.edit = { kind: 'ground', before, track: this.track, h: this.hitHeight, x: this.hit.x, z: this.hit.z, done: new Set(), changed: false }
    this.brushTo(this.hit.x, this.hit.z)
    return true
  }

  private brushTo(x: number, z: number): void {
    const ed = this.edit
    if (ed?.kind !== 'ground') return
    this.showBrush(x, ed.h, z)
    // Fill in between two pointer positions.
    const steps = Math.max(1, Math.ceil(Math.hypot(x - ed.x, z - ed.z) / Math.max(4, this.groundSize / 2)))
    const fresh: number[] = []
    for (let k = 1; k <= steps; k++) {
      const f = k / steps
      for (const key of cellsUnder(this.data.ground, ed.x + (x - ed.x) * f, ed.z + (z - ed.z) * f, this.groundSize)) {
        if (ed.done.has(key)) continue
        ed.done.add(key)
        fresh.push(key)
      }
    }
    ed.x = x
    ed.z = z
    if (!fresh.length) return
    const ground = shapeGround(this.data.ground, ed.track, fresh, this.groundOp)
    if (JSON.stringify(ground) === JSON.stringify(this.data.ground)) return
    this.data = { ...this.data, ground }
    if (!ground) delete this.data.ground
    ed.changed = true
    this.stale = true
  }

  /** Start painting people (or rubbing them out) under a screen point. */
  private startCrowd(x: number, y: number): boolean {
    if (!this.track || !this.screenToGround(x, y)) return false
    const before = JSON.stringify({ data: this.data, sel: this.sel, scSel: this.scSel })
    this.edit = { kind: 'crowd', before, x: this.hit.x, z: this.hit.z, changed: false }
    this.crowdTo(this.hit.x, this.hit.z)
    return true
  }

  private crowdTo(x: number, z: number): void {
    const ed = this.edit
    if (ed?.kind !== 'crowd') return
    this.showBrush(x, this.hitHeight, z)
    const was = this.data.crowd ?? []
    let crowd = was
    // Fill in between two pointer positions.
    const steps = Math.max(1, Math.ceil(Math.hypot(x - ed.x, z - ed.z) / (this.crowdSize / 2)))
    const brush = this.crowdOp === 'paint' ? paintCrowd : eraseCrowd
    for (let k = 1; k <= steps; k++) crowd = brush(crowd, ed.x + ((x - ed.x) * k) / steps, ed.z + ((z - ed.z) * k) / steps, this.crowdSize)
    ed.x = x
    ed.z = z
    if (crowd === was) return
    this.data = { ...this.data, crowd }
    if (!crowd.length) delete this.data.crowd
    ed.changed = true
    this.stale = true
  }

  private get brushSize(): number {
    return this.tool === 'crowd' ? this.crowdSize : this.groundSize
  }

  private showBrush(x: number, y: number, z: number): void {
    this.brush.visible = true
    this.brush.position.set(x, y + 0.2, z)
    this.brush.scale.set(this.brushSize, 1, this.brushSize)
  }

  private moveEdit(x: number, y: number): void {
    const ed = this.edit
    if (!ed) return
    if (ed.kind === 'ground') {
      if (this.screenToPlane(x, y, ed.h)) this.brushTo(this.hit.x, this.hit.z)
      return
    }
    if (ed.kind === 'crowd') {
      if (this.screenToGround(x, y)) this.crowdTo(this.hit.x, this.hit.z)
      return
    }
    if (ed.kind === 'stamp') {
      if (ed.remove || !this.screenToGround(x, y)) return
      ed.track.query(this.hit.x, this.hit.z, -1, this.gs)
      const s = this.gs.offDist > ed.track.width * 1.5 ? null : this.gs.s
      if (s === ed.s || (s !== null && ed.s !== null && Math.abs(s - ed.s) < 2)) return
      ed.s = s
      this.stale = true
      return
    }
    if (ed.kind === 'paint') {
      const s = this.roadAt(x, y)
      if (s !== null) this.paintTo(s)
      return
    }
    // The Road follows the pointer up the screen, a whole level at a time.
    const px = Math.max(MIN_LEVEL_PX, (LEVEL * COS_PITCH) / this.worldPerPx())
    const want = Math.round((ed.y - y) / px)
    const pieces = JSON.parse(ed.pieces) as Piece[]
    const levels = liftRoad(pieces, ed.piece, this.spread, want)
    if (levels === ed.levels) return
    ed.levels = levels
    this.data.pieces = pieces
    this.stale = true
  }

  private paintTo(s: number): void {
    const ed = this.edit
    if (ed?.kind !== 'paint') return
    // Fill in between two pointer positions, unless the pointer jumped to another stretch of Road.
    const from = Math.abs(s - ed.s) < 60 ? ed.s : s
    ed.s = s
    if (!paintRoad(this.data.pieces, this.layout!, Math.min(from, s) - BRUSH, Math.max(from, s) + BRUSH, this.surface)) return
    ed.changed = true
    this.stale = true
  }

  /** Per frame at most, and less often where a long Stage takes a while to draw. */
  private redrawEdit(): void {
    const t0 = performance.now()
    if (t0 < this.nextDraw) return
    this.stale = false
    if (this.edit?.kind === 'crowd') {
      // The Road hasn't changed: only the people need drawing again.
      this.rebuildCrowd()
      this.renderBar()
    } else {
      this.fitStamp()
      this.rebuild()
    }
    const t1 = performance.now()
    this.nextDraw = t1 + (t1 - t0)
  }

  private endEdit(): void {
    const ed = this.edit
    if (!ed) return
    if (this.stale) this.fitStamp()
    this.edit = null
    this.stale = false
    if (ed.kind === 'paint' || ed.kind === 'ground' || ed.kind === 'crowd' ? ed.changed : ed.kind === 'lift' ? ed.levels !== 0 : ed.remove || ed.stamp) {
      if (ed.kind === 'stamp') this.sel = this.data.pieces.length - 1
      this.pushSnapshot(ed.before)
      this.persist()
    }
    this.rebuild()
    if (ed.kind === 'stamp' && !ed.remove && !ed.stamp && ed.s !== null) this.flash('No room for a roundabout here')
    if (ed.kind === 'crowd' && this.crowdOp === 'paint' && (this.data.crowd?.length ?? 0) >= MOST_PEOPLE * 2) this.flash(`That's the most people a Stage can hold`)
  }

  // ── Drawing ──────────────────────────────────────────

  private clearGroup(): void {
    for (const c of [...this.group.children]) {
      this.group.remove(c)
      if (c !== this.marker && c !== this.ring && c !== this.preview && c !== this.brush) disposeGroup(c)
    }
  }

  private rebuild(): void {
    this.clearGroup()
    const td = piecesToTrackData(this.data)
    this.track = new Track(td)
    this.layout = layoutPieces(this.data)
    this.overlaps = findOverlaps(this.layout, td.width)
    const view = buildTrackView(this.track)
    this.host.lighting.prepareObject(view)
    this.group.add(view)
    const idx = (s: number) => this.sampleAt(this.track!, s)
    const span = (i: number) => [idx(this.layout!.pieceS[i]), idx(this.layout!.pieceS[i + 1])] as const
    for (const i of this.overlaps) {
      const [a, b] = span(i)
      this.group.add(buildRoadOverlay(this.track, a, b, BAD_COLOR, 0.55))
    }
    if (this.tool === 'draw') {
      const n = this.data.pieces.length
      // Drawing carries on from the arrow: the Road after it is faded, since a new line replaces it.
      if (this.sel < n - 1) this.group.add(buildRoadOverlay(this.track, idx(this.layout.pieceS[this.sel + 1]), idx(this.layout.pieceS[n]), '#ffffff', 0.55, 1.05))
      const at = this.sel >= 0 ? this.layout.ends[this.sel] : this.layout.start
      const h = (at.deg * Math.PI) / 180
      this.marker.position.set(at.x + Math.sin(h) * 3, at.e + 2, at.z + Math.cos(h) * 3)
      this.marker.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(Math.sin(h), 0, Math.cos(h)))
      this.group.add(this.marker)
    } else if (this.tool === 'ground' || this.tool === 'crowd') this.group.add(this.brush)
    else if (this.tool === 'lift') {
      // Height is hard to see from this camera: tint raised Road amber and lowered Road blue, deeper with height.
      const hs = jointHeights(this.data.pieces)
      this.data.pieces.forEach((_, i) => {
        const mid = (hs[i] + hs[i + 1]) / 2
        if (!mid) return
        const [a, b] = span(i)
        this.group.add(buildRoadOverlay(this.track!, a, b, mid > 0 ? UP_COLOR : DOWN_COLOR, Math.min(0.75, 0.2 + (Math.abs(mid) / LEVEL) * 0.13)))
      })
      const ed = this.edit
      if (ed?.kind === 'lift') {
        const [a] = span(Math.max(0, ed.piece - this.spread))
        const [, b] = span(Math.min(this.data.pieces.length - 1, ed.piece + this.spread))
        this.group.add(buildRoadOverlay(this.track, a, b, SEL_COLOR, 0.45, 1.12))
      }
    }
    this.rebuildScenery()
    this.rebuildCrowd()
    this.renderBar()
  }

  private clearCrowd(): void {
    if (!this.crowdView) return
    this.host.scene.remove(this.crowdView.mesh)
    this.crowdView.dispose()
    this.crowdView = null
  }

  /** Everyone painted, as they stand before a race. */
  private rebuildCrowd(): void {
    this.clearCrowd()
    const view = this.track && CrowdView.of(this.track, this.data.crowd)
    if (!view) return
    view.reset(1)
    this.host.lighting.prepareObject(view.mesh)
    this.host.scene.add(view.mesh)
    this.crowdView = view
  }

  /** Index of the Track sample at distance s. */
  private sampleAt(t: Track, s: number): number {
    const ps = t.ps
    let lo = 0
    let hi = ps.length - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (ps[m] < s) lo = m + 1
      else hi = m
    }
    return lo
  }

  /** Placed models as plain meshes (shared geometry), plus the selection ring. */
  private rebuildScenery(): void {
    this.sceneryGroup.clear()
    this.itemObjs = []
    this.items.forEach((it) => {
      const obj = new Group()
      this.placeObj(obj, it)
      this.sceneryGroup.add(obj)
      this.itemObjs.push(obj)
    })
    this.updateRing()
    this.sceneryGroup.add(this.ring, this.route)
  }

  private groundAt(x: number, z: number): number {
    if (!this.track) return 0
    return groundHeight(this.track, x, z, this.gs)
  }

  /** Gates and bridges stand across the Road, not just anywhere. */
  private onRoad(it: SceneryItem): boolean {
    return !!this.track && assetById(it.m)?.sits === 'road'
  }

  /** Move a gate or bridge to the nearest place across the Road. */
  private toRoad(it: SceneryItem): void {
    const at = this.onRoad(it) && acrossRoad(this.track!, it.x, it.z, it.r, Infinity, assetById(it.m)!.size[2])
    if (at) Object.assign(it, { x: at.x, z: at.z, r: at.r })
  }

  private placeObj(obj: Group, it: SceneryItem): void {
    // As the race places it (buildScenery).
    const asset = assetById(it.m)
    if (!asset) return // no longer in the catalogue
    const spot = this.track && roadSpot(this.track, asset, it)
    if (spot || obj.userData.fitted || !obj.children.length) {
      if (obj.userData.fitted) disposeScenery(obj)
      obj.clear()
      obj.userData.fitted = !!spot
      obj.add(spot ? roadAssetMesh(this.track!, asset, spot) : catalogueMesh(asset))
      this.host.lighting.prepareObject(obj)
    }
    if (spot) {
      obj.position.set(0, 0, 0)
      obj.rotation.set(0, 0, 0)
      return
    }
    obj.position.set(it.x, this.groundAt(it.x, it.z), it.z)
    obj.rotation.set(0, (it.r * Math.PI) / 180, 0)
  }

  /** The loop the selected machine will drive (hidden while it is being dragged). */
  private updateRoute(): void {
    const it = this.tool === 'scenery' && !this.drag ? this.selItem : null
    const moves = !!it && !!this.track && !!assetById(it.m)?.moves
    this.route.visible = false
    this.stuck = false
    if (!moves) return
    const { route } = planPatrols(this.track!, this.items, placedObstacles(this.track!, this.items), this.data.crowd).get(it)!
    this.stuck = !route.length
    if (this.stuck) return
    const at: Vector3[] = []
    for (let i = 0; i < route.length; i += 2) at.push(new Vector3(route[i], this.groundAt(route[i], route[i + 1]) + 0.4, route[i + 1]))
    this.route.geometry.dispose()
    this.route.geometry = new BufferGeometry().setFromPoints(at)
    this.route.visible = true
  }

  private updateRing(): void {
    this.updateRoute()
    const it = this.tool === 'scenery' ? this.selItem : null
    this.ring.visible = !!it
    if (!it) return
    const r = (assetById(it.m)?.radius ?? 4) * 0.9
    this.ring.position.set(it.x, this.groundAt(it.x, it.z) + 0.3, it.z)
    this.ring.scale.set(r, 1, r)
  }

  private renderBar(): void {
    this.el.querySelectorAll<HTMLButtonElement>('.ed-tabs button').forEach((b) => {
      const on = b.dataset.v === this.tool
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    })
    if (this.tool === 'scenery') this.renderSceneryBar()
    else this.renderRoadBar()
  }

  /** Options and hint for the tool in use. */
  private renderRoadBar(): void {
    this.toolsEl.innerHTML = `
      <button data-a="undo" ${this.undoStack.length ? '' : 'disabled'}>UNDO</button>
      <button data-a="fit">FIT</button>
      <button data-a="more">•••</button>`
    this.gridEl.className = 'ed-grid'
    this.gridEl.innerHTML = ''
    const n = this.data.pieces.length
    const surfaces = `<div class="ed-chips">${SURFACES.map((s) => `<button data-a="surface" data-v="${s}" class="chip s-${s} ${this.surface === s ? 'on' : ''}">${s.toUpperCase()}</button>`).join('')}</div>`
    const len = this.layout ? this.layout.pieceS.at(-1)! - this.layout.pieceS[0] : 0
    let hint = 'Drag to move the view'
    if (this.tool === 'draw') {
      this.attrsEl.innerHTML = surfaces + `<div class="ed-chips"><button data-a="trim" class="chip" ${this.sel < n - 1 ? '' : 'disabled'}>CUT AFTER ARROW</button></div>`
      hint = this.sel < n - 1 ? 'Draw on from the arrow' : 'Drag to draw the Road'
    } else if (this.tool === 'paint') {
      this.attrsEl.innerHTML = surfaces
      hint = 'Drag along the Road to paint it'
    } else if (this.tool === 'lift') {
      this.attrsEl.innerHTML = `<div class="ed-chips">${SPREADS.map((w) => `<button data-a="spread" data-v="${w.n}" class="chip ${this.spread === w.n ? 'on' : ''}">${w.label}</button>`).join('')}</div>`
      hint = 'Drag the Road up or down'
      const ed = this.edit
      if (ed?.kind === 'lift') {
        const hs = jointHeights(this.data.pieces)
        const h = (hs[ed.piece] + hs[ed.piece + 1]) / 2
        hint = `Height ${h > 0 ? '+' : ''}${h.toFixed(1)} m`
      }
    } else if (this.tool === 'ground') {
      this.attrsEl.innerHTML =
        `<div class="ed-chips">${GROUND_OPS.map((o) => `<button data-a="groundOp" data-v="${o.id}" class="chip ${this.groundOp === o.id ? 'on' : ''}">${o.label}</button>`).join('')}</div>` +
        `<div class="ed-chips">${GROUND_SIZES.map((o) => `<button data-a="groundSize" data-v="${o.r}" class="chip ${this.groundSize === o.r ? 'on' : ''}">${o.label}</button>`).join('')}</div>`
      hint = { lift: 'Drag to lift the ground a step', push: 'Drag to push the ground down a step', flatten: 'Drag to flatten the ground' }[this.groundOp]
    } else if (this.tool === 'crowd') {
      const people = (this.data.crowd?.length ?? 0) / 2
      this.attrsEl.innerHTML =
        `<div class="ed-chips">${CROWD_OPS.map((o) => `<button data-a="crowdOp" data-v="${o.id}" class="chip ${this.crowdOp === o.id ? 'on' : ''}">${o.label}</button>`).join('')}</div>` +
        `<div class="ed-chips">${CROWD_SIZES.map((o) => `<button data-a="crowdSize" data-v="${o.r}" class="chip ${this.crowdSize === o.r ? 'on' : ''}">${o.label}</button>`).join('')}</div>`
      hint = `${this.crowdOp === 'paint' ? 'Drag to paint people' : 'Drag to rub people out'} · <b>${people}</b> so far`
    } else {
      this.attrsEl.innerHTML = ''
      if (this.tool === 'stamp') {
        const ed = this.edit
        hint = 'Press on the Road to add one, tap one to remove it'
        if (ed?.kind === 'stamp') {
          if (ed.remove) hint = 'Let go to remove it'
          else if (ed.stamp) hint = ed.stamp.moved ? 'Let go to place it: the Road after it moves' : 'Let go to place it'
          else hint = ed.s === null ? 'Off the Road' : 'No room here'
        }
      }
    }
    this.infoEl.innerHTML =
      `${hint} · <b>${(len / 1000).toFixed(2)}</b> km` + (this.overlaps.size ? ' · <span class="warn">Road overlaps</span>' : '')
  }

  private renderSceneryBar(): void {
    const it = this.selItem
    const gate = !!it && this.onRoad(it)
    const turn = gate ? 180 : SNAP_ROT
    this.toolsEl.innerHTML = `
      <button data-a="undo">UNDO</button>
      <button data-a="del" ${it ? '' : 'disabled'}>DELETE</button>
      <button data-a="dup" ${it ? '' : 'disabled'}>COPY</button>
      <button data-a="fit">FIT</button>
      <button data-a="more">•••</button>`
    this.attrsEl.innerHTML = `
      <div class="ed-chips">
        <button data-a="turn" data-v="-1" class="chip" ${it ? '' : 'disabled'}>⟲ ${turn}°</button>
        <button data-a="turn" data-v="1" class="chip" ${it ? '' : 'disabled'}>⟳ ${turn}°</button>
        <button data-a="snap" class="chip ${this.snapOn ? 'on' : ''}">SNAP</button>
        <button data-a="auto" class="chip ${this.data.autoScenery !== false ? 'on' : ''}">AUTO SCENERY</button>
      </div>
      <div class="ed-chips">${(['all', ...GROUPS] as const)
        .map((k) => `<button data-a="tray" data-v="${k}" class="chip ${this.trayGroup === k ? 'on' : ''}">${k.toUpperCase()}</button>`)
        .join('')}</div>`
    this.gridEl.className = 'ed-grid models'
    this.gridEl.innerHTML = CATALOGUE.filter((d) => this.trayGroup === 'all' || assetById(d.id)!.group === this.trayGroup).map((d) => {
      let img = this.thumbs.get(d.id)
      if (!img) this.thumbs.set(d.id, (img = assetThumb(assetById(d.id)!)))
      return `<button data-a="place" data-v="${escapeHtml(d.id)}" class="ed-model"><img src="${img}" alt="" /><span>${escapeHtml(d.name)}</span></button>`
    }).join('')
    const name = it ? (assetById(it.m)?.entry.name ?? it.m) : ''
    this.infoEl.innerHTML = it
      ? `<b>${escapeHtml(name)}</b> · ${gate ? 'drag along the Road' : this.stuck ? 'no room to drive about here: it needs open ground beside the Road' : `${Math.round(it.r)}° · drag to move`}`
      : `<b>${this.items.length}</b> placed · tap a model to drop it in the middle of the view`
  }

  private flashTimer = 0

  private flash(msg: string): void {
    this.infoEl.innerHTML = `<span class="warn">${escapeHtml(msg)}</span>`
    clearTimeout(this.flashTimer)
    this.flashTimer = window.setTimeout(() => this.renderBar(), 1800)
  }

  // ── Camera ───────────────────────────────────────────

  private setZoom(z: number): void {
    this.zoom = Math.max(0.06, Math.min(3, z))
  }

  /** World metres per screen pixel at the current zoom. */
  private worldPerPx(): number {
    const cam = this.host.rig.camera
    return (cam.right - cam.left) / cam.zoom / this.host.canvas.clientWidth
  }

  /** Frame the whole stage (from just before the start line) and its scenery. */
  private fit(): void {
    const L = this.layout
    if (!L) return
    const pts: number[] = []
    for (const g of L.piecePts) pts.push(...g)
    // Start line and the last bit of lead-in, plus the run-out.
    pts.push(L.start.x, L.start.z, 0, ...L.leadPts.slice(-30), ...L.runPts)
    for (const it of this.items) pts.push(it.x, it.z, 0)
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (let i = 0; i < pts.length; i += 3) {
      const sx = (pts[i] - pts[i + 1]) * ISO
      const sy = (pts[i] + pts[i + 1]) * ISO
      x0 = Math.min(x0, sx)
      x1 = Math.max(x1, sx)
      y0 = Math.min(y0, sy)
      y1 = Math.max(y1, sy)
    }
    const cam = this.host.rig.camera
    const w = cam.right - cam.left
    const h = cam.top - cam.bottom
    // Fit between the bars at the top of the screen and the panel at the bottom.
    const screen = this.host.canvas.clientHeight || 1
    const top = (this.toolsEl.getBoundingClientRect().bottom + 12) / screen
    const bottom = (this.gridEl.parentElement!.offsetHeight + 12) / screen
    const z = Math.min(w / (x1 - x0 + 40), (h * Math.max(0.2, 1 - top - bottom)) / ((y1 - y0) * SIN_PITCH + 40))
    this.setZoom(z)
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    const nudge = ((h / this.zoom) * (bottom - top)) / 2 / SIN_PITCH
    this.focus.set((cx + cy) / (2 * ISO) - SCREEN_UP.x * nudge, 0, (cy - cx) / (2 * ISO) - SCREEN_UP.z * nudge)
  }

  private pan(dx: number, dy: number): void {
    const k = this.worldPerPx()
    // Screen right is (1, 0, -1)/√2 on the ground; screen down is -SCREEN_UP, foreshortened by sin(pitch).
    this.focus.x -= ISO * dx * k
    this.focus.z -= -ISO * dx * k
    this.focus.x += (SCREEN_UP.x * dy * k) / SIN_PITCH
    this.focus.z += (SCREEN_UP.z * dy * k) / SIN_PITCH
  }

  // ── Pointer ──────────────────────────────────────────

  /** Where a screen point meets the level plane at height `h`. */
  private screenToPlane(x: number, y: number, h: number): boolean {
    const r = this.host.canvas.getBoundingClientRect()
    this.ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1)
    this.ray.setFromCamera(this.ndc, this.host.rig.camera)
    this.plane.constant = -h
    return this.ray.ray.intersectPlane(this.plane, this.hit) !== null
  }

  /** Where a screen point meets the ground or Road (its height goes in hitHeight). False if it misses. */
  private screenToGround(x: number, y: number): boolean {
    const r = this.host.canvas.getBoundingClientRect()
    this.ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1)
    this.ray.setFromCamera(this.ndc, this.host.rig.camera)
    if (this.track?.ground) {
      // Steps can hide what is behind them: come down the line of sight until it goes underground.
      const top = MAX_LEVEL * LEVEL
      for (let h = Math.max(top, ...this.track.pe.filter((_, i) => i % 20 === 0)); h > -top - 1; h -= LEVEL / 4) {
        this.plane.constant = -h
        if (!this.ray.ray.intersectPlane(this.plane, this.hit)) return false
        this.hitHeight = this.groundAt(this.hit.x, this.hit.z)
        if (this.hitHeight >= h) return true
      }
      return true
    }
    let h = 0
    for (let k = 0; k < 3; k++) {
      this.plane.constant = -h
      if (!this.ray.ray.intersectPlane(this.plane, this.hit)) return false
      if (!this.track) return true
      this.track.query(this.hit.x, this.hit.z, -1, this.gs)
      h = this.hitHeight = this.gs.height
    }
    return true
  }

  /** The placed model under a screen point (the closest one whose footprint contains it), or -1. */
  private pickItem(x: number, y: number): number {
    if (!this.screenToGround(x, y)) return -1
    let best = -1
    let bestD = Infinity
    this.items.forEach((it, i) => {
      const asset = assetById(it.m)
      if (!asset) return // no longer in the catalogue: not drawn, so not picked
      const r = Math.max(1.5, asset.radius * 0.8)
      const d = Math.hypot(it.x - this.hit.x, it.z - this.hit.z)
      if (d < r && d < bestD) {
        best = i
        bestD = d
      }
    })
    return best
  }

  private down(e: PointerEvent): void {
    if (!this.active) return
    this.host.canvas.setPointerCapture(e.pointerId)
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY })
    if (this.ptrs.size === 2) {
      this.pinch = this.pinchDist()
      this.endDrag()
      // A second finger means pan or zoom, not a line.
      this.cancelStroke()
      this.penId = -1
    } else if (this.tool !== 'scenery') {
      this.penId = -1
      if (e.button !== 0 || this.ptrs.size !== 1) return
      if (this.tool === 'draw') {
        // The line starts once the pointer moves: a tap moves the arrow instead.
        this.penId = e.pointerId
      } else if (this.tool === 'stamp') {
        if (this.startStamp(e.clientX, e.clientY)) this.penId = e.pointerId
      } else if (this.tool === 'ground') {
        if (this.startGround(e.clientX, e.clientY)) this.penId = e.pointerId
      } else if (this.tool === 'crowd') {
        if (this.startCrowd(e.clientX, e.clientY)) this.penId = e.pointerId
      } else if (this.tool === 'paint' || this.tool === 'lift') {
        // On the Road the tool takes hold; anywhere else pans.
        const s = this.roadAt(e.clientX, e.clientY)
        if (s === null) return
        this.penId = e.pointerId
        this.startEdit(this.tool, e.clientY, s)
      }
    } else if (this.tool === 'scenery') {
      // Pressing on a model grabs it (and selects it); anywhere else pans.
      const i = this.pickItem(e.clientX, e.clientY)
      if (i >= 0) {
        const it = this.items[i]
        if (i !== this.scSel) {
          this.scSel = i
          this.updateRing()
          this.renderBar()
        }
        this.drag = { idx: i, ox: it.x - this.hit.x, oz: it.z - this.hit.z, moved: false }
      }
    }
  }

  private move(e: PointerEvent): void {
    const p = this.ptrs.get(e.pointerId)
    if (this.active && !p && (this.tool === 'ground' || this.tool === 'crowd') && e.pointerType === 'mouse' && this.screenToGround(e.clientX, e.clientY)) {
      this.showBrush(this.hit.x, this.hitHeight, this.hit.z)
    }
    if (!this.active || !p) return
    if (this.drag && this.ptrs.size === 1) {
      if (!this.drag.moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 6) return
      if (!this.screenToGround(e.clientX, e.clientY)) return
      const it = this.items[this.drag.idx]
      if (!this.drag.moved) {
        this.pushUndo()
        this.drag.moved = true
      }
      const s = this.snapOn ? SNAP_POS : 0.01
      it.x = snap(this.hit.x + this.drag.ox, s)
      it.z = snap(this.hit.z + this.drag.oz, s)
      this.toRoad(it)
      this.placeObj(this.itemObjs[this.drag.idx], it)
      this.updateRing()
    } else if (e.pointerId === this.penId && this.edit) this.moveEdit(e.clientX, e.clientY)
    else if (e.pointerId === this.penId) {
      if (!this.stroke) {
        if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 8) return
        this.startStroke(p.sx, p.sy)
      }
      this.extendStroke(e.clientX, e.clientY)
    } else if (this.ptrs.size === 1) this.pan(e.clientX - p.x, e.clientY - p.y)
    // Two fingers: each moves the view by half its own movement, so together they carry it along.
    else if (this.ptrs.size === 2) this.pan((e.clientX - p.x) / 2, (e.clientY - p.y) / 2)
    p.x = e.clientX
    p.y = e.clientY
    if (this.ptrs.size === 2) {
      const d = this.pinchDist()
      if (this.pinch > 0) this.setZoom(this.zoom * (d / this.pinch))
      this.pinch = d
    }
  }

  private endDrag(): void {
    if (this.drag?.moved) {
      this.drag = null
      this.persist()
      this.updateRing()
      this.renderBar()
    }
    this.drag = null
  }

  private up(e: PointerEvent): void {
    const p = this.ptrs.get(e.pointerId)
    if (!p) return
    this.ptrs.delete(e.pointerId)
    this.pinch = 0
    const dragged = this.drag !== null
    this.endDrag()
    if (dragged) return
    if (e.pointerId === this.penId) {
      this.penId = -1
      if (this.stroke || this.edit) {
        if (e.type === 'pointercancel') this.cancelStroke()
        else if (this.stroke) this.endStroke()
        else this.endEdit()
        if (e.pointerType !== 'mouse') this.brush.visible = false
        return
      }
    }
    if (this.active && this.ptrs.size === 0 && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 8) this.tap(e.clientX, e.clientY)
  }

  private pinchDist(): number {
    const [a, b] = [...this.ptrs.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  /** Draw: move the arrow to the Road under a screen point. Scenery: a tap on empty ground deselects. */
  private tap(x: number, y: number): void {
    if (this.tool === 'scenery') {
      if (this.scSel >= 0) {
        this.scSel = -1
        this.updateRing()
        this.renderBar()
      }
      return
    }
    if (this.tool !== 'draw') return
    const s = this.roadAt(x, y)
    // Off the Road, the arrow goes back to the end.
    this.sel = s === null ? this.data.pieces.length - 1 : this.jointNear(s)
    this.rebuild()
  }

  /** The piece whose end is nearest to distance s along the Road (-1: the start line). */
  private jointNear(s: number): number {
    const ps = this.layout!.pieceS
    let best = 0
    for (let i = 1; i < ps.length; i++) if (Math.abs(ps[i] - s) < Math.abs(ps[best] - s)) best = i
    return best - 1
  }
}
