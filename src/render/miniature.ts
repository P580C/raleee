/**
 * Miniature look: the top and bottom of the screen fall out of focus, like a close-up photo of a scale model
 * (tilt-shift). It is faked by screen height alone, not by real depth, so it stays cheap on a phone: the
 * finished frame is copied off the canvas, shrunk and blurred at two small sizes, and only the soft bands are
 * drawn back over it. The sharp middle, its anti-aliasing and its tone mapping are never touched.
 */
import { FramebufferTexture, LinearFilter, ShaderMaterial, type Texture, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

/** Height (px) the frame is shrunk to before blurring, so the blur is the same share of any screen. */
const SMALL_H = 420
/** The band that stays sharp, in screen heights from the bottom. More road ahead than behind. */
const SHARP_BOTTOM = 0.3
const SHARP_TOP = 0.66
/** Screen heights over which it goes from sharp to fully soft. */
const FALL_BOTTOM = 0.3
const FALL_TOP = 0.34
/** Sharp space kept above and below the car wherever it is on the screen. */
const CAR_CLEAR = 0.09

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}`

/** Average of a 4 x 4 block of pixels in four reads, so thin lines don't sparkle as they shrink. */
const SHRINK = /* glsl */ `
uniform sampler2D map;
uniform vec2 texel;
varying vec2 vUv;
void main() {
	vec2 o = texel * 0.25;
	gl_FragColor = 0.25 * ( texture2D( map, vUv + o ) + texture2D( map, vUv - o )
		+ texture2D( map, vUv + vec2( o.x, - o.y ) ) + texture2D( map, vUv + vec2( - o.x, o.y ) ) );
}`

/** 9-tap Gaussian along one axis in five reads. */
const BLUR = /* glsl */ `
uniform sampler2D map;
uniform vec2 texel;
varying vec2 vUv;
void main() {
	vec2 a = texel * 1.3846153846;
	vec2 b = texel * 3.2307692308;
	gl_FragColor = texture2D( map, vUv ) * 0.2270270270
		+ ( texture2D( map, vUv + a ) + texture2D( map, vUv - a ) ) * 0.3162162162
		+ ( texture2D( map, vUv + b ) + texture2D( map, vUv - b ) ) * 0.0702702703;
}`

/** Sharp -> slightly soft -> soft, by distance from the sharp band. */
const BANDS = /* glsl */ `
uniform sampler2D soft;
uniform sampler2D softer;
uniform vec2 sharp;
uniform vec2 fall;
uniform float strength;
varying vec2 vUv;
void main() {
	float out01 = max( ( sharp.x - vUv.y ) / fall.x, ( vUv.y - sharp.y ) / fall.y );
	if ( out01 <= 0.0 ) discard;
	float k = min( out01, 1.0 );
	k = k * k * ( 3.0 - 2.0 * k ) * strength;
	vec3 c = mix( texture2D( soft, vUv ).rgb, texture2D( softer, vUv ).rgb, smoothstep( 0.3, 1.0, k ) );
	gl_FragColor = vec4( c, smoothstep( 0.0, 0.3, k ) );
}`

const pass = (fragmentShader: string, uniforms: ShaderMaterial['uniforms'], transparent = false) =>
  new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, transparent, depthTest: false, depthWrite: false })

const target = () => new WebGLRenderTarget(1, 1, { depthBuffer: false })

export class Miniature {
  private frame: FramebufferTexture | null = null
  private readonly size = new Vector2()
  private readonly want = new Vector2()
  /** The two blurs (the second half the size of the first), each with a target to swap with. */
  private readonly soft = [target(), target()] as const
  private readonly softer = [target(), target()] as const
  private readonly shrink = pass(SHRINK, { map: { value: null }, texel: { value: new Vector2() } })
  private readonly blur = pass(BLUR, { map: { value: null }, texel: { value: new Vector2() } })
  private readonly bands = pass(
    BANDS,
    {
      soft: { value: this.soft[0].texture },
      softer: { value: this.softer[0].texture },
      sharp: { value: new Vector2() },
      fall: { value: new Vector2(FALL_BOTTOM, FALL_TOP) },
      strength: { value: 0 },
    },
    true,
  )
  private readonly quad = new FullScreenQuad(this.shrink)

  constructor(private readonly renderer: WebGLRenderer) {}

  /**
   * Soften the frame now on the canvas. `carY` is the car's screen height (0 = bottom, 1 = top): the sharp
   * band stretches to keep it in focus. `strength` is 0..1.
   */
  render(carY: number, strength: number): void {
    const r = this.renderer
    this.resize()
    r.copyFramebufferToTexture(this.frame!)
    const autoClear = r.autoClear
    r.autoClear = false
    this.soften(this.frame!, this.soft)
    this.soften(this.soft[0].texture, this.softer)
    const u = this.bands.uniforms
    const y = Math.min(1, Math.max(0, carY))
    u.sharp.value.set(Math.min(SHARP_BOTTOM, y - CAR_CLEAR), Math.max(SHARP_TOP, y + CAR_CLEAR))
    u.strength.value = strength
    this.draw(this.bands, null)
    r.autoClear = autoClear
  }

  /** Shrink `from` into to[0], then blur it across and up. */
  private soften(from: Texture, to: readonly [WebGLRenderTarget, WebGLRenderTarget]): void {
    const [a, b] = to
    const s = this.shrink.uniforms
    s.map.value = from
    s.texel.value.set(1 / a.width, 1 / a.height)
    this.draw(this.shrink, a)
    const u = this.blur.uniforms
    u.map.value = a.texture
    u.texel.value.set(1 / a.width, 0)
    this.draw(this.blur, b)
    u.map.value = b.texture
    u.texel.value.set(0, 1 / a.height)
    this.draw(this.blur, a)
  }

  private draw(m: ShaderMaterial, to: WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(to)
    this.quad.material = m
    this.quad.render(this.renderer)
  }

  /** Match the canvas; the textures are only remade when it changes size. */
  private resize(): void {
    this.renderer.getDrawingBufferSize(this.want)
    if (this.frame && this.want.equals(this.size)) return
    this.size.copy(this.want)
    this.frame?.dispose()
    this.frame = new FramebufferTexture(this.size.x, this.size.y)
    this.frame.minFilter = this.frame.magFilter = LinearFilter
    const k = Math.min(1, SMALL_H / this.size.y)
    const w = Math.max(1, Math.round(this.size.x * k))
    const h = Math.max(1, Math.round(this.size.y * k))
    for (const t of this.soft) t.setSize(w, h)
    for (const t of this.softer) t.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1))
  }
}
