/**
 * Race HUD: the Time, Conditions, speed readout, restart and back buttons, the Time Trial countdown,
 * split pop-ups, the finish and CRASHED screens, the fade overlay and the debug perf line.
 */
import type { RunResult, Split } from '../sim/timeTrial'
import type { TimeOfDay, Weather } from '../sim/weather'

const WEATHER_LABELS: Record<Weather, string> = { clear: '☀ CLEAR', rain: '☂ RAIN', snow: '❄ SNOW', fog: '≋ FOG' }

/** Conditions as the HUD shows them: ☀ CLEAR, ☾ NIGHT · ☂ RAIN … */
export function conditionsLabel(w: Weather, time: TimeOfDay): string {
  const label = WEATHER_LABELS[w]
  return time === 'night' ? (w === 'clear' ? '☾ NIGHT' : `☾ NIGHT · ${label}`) : label
}

/** 1ST, 2ND, 3RD, 4TH … */
export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'TH' : (['TH', 'ST', 'ND', 'RD'][n % 10] ?? 'TH')
  return `${n}${s}`
}

/** A signed Time difference: +0.42 / -1.07. */
export function formatDelta(d: number): string {
  return `${d < 0 ? '-' : '+'}${Math.abs(d).toFixed(2)}`
}

export function formatTime(t: number): string {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`
}

export class Hud {
  private readonly speedEl: HTMLDivElement
  private readonly timeEl: HTMLDivElement
  private readonly finishEl: HTMLDivElement
  private readonly countEl: HTMLDivElement
  private readonly splitEl: HTMLDivElement
  private shownTime = ''
  private shownCount = ''
  private splitTimer = 0
  private resultShown = false
  private readonly fadeEl: HTMLDivElement
  private readonly perfEl: HTMLDivElement | null
  private shownSpeed = -1

  private acc = 0
  private readonly els: HTMLElement[] = []
  private readonly backEl: HTMLButtonElement
  private readonly restartEl: HTMLButtonElement
  private readonly damageEl: HTMLDivElement
  private readonly failEl: HTMLDivElement
  private failTimer = 0
  private shownDamage = ''
  private readonly weatherEl: HTMLDivElement

  constructor(
    parent: HTMLElement,
    private readonly onRestart: () => void,
    private readonly onBack: () => void,
    debug: boolean,
  ) {
    const speed = document.createElement('div')
    speed.className = 'hud-speed'
    parent.appendChild(speed)
    this.speedEl = speed

    const time = document.createElement('div')
    time.className = 'hud-time'
    parent.appendChild(time)
    this.timeEl = time

    const finish = document.createElement('div')
    finish.className = 'hud-finish'
    finish.style.display = 'none'
    // Buttons inside the result screen (rebuilt each time): RETRY and MENU / EDIT.
    finish.addEventListener('pointerdown', (e) => {
      const a = (e.target as Element).closest('button')?.dataset.a
      if (!a) return
      e.stopPropagation()
      e.preventDefault()
      if (a === 'retry') this.onRestart()
      else if (a === 'back') this.onBack()
    })
    parent.appendChild(finish)
    this.finishEl = finish

    const count = document.createElement('div')
    count.className = 'hud-count'
    parent.appendChild(count)
    this.countEl = count

    const split = document.createElement('div')
    split.className = 'hud-split'
    parent.appendChild(split)
    this.splitEl = split

    // Damage: a small top-down car, Front / wheels (Suspension) / Body tinted from white to red.
    const damage = document.createElement('div')
    damage.className = 'hud-damage'
    damage.style.display = 'none'
    damage.innerHTML = `<svg viewBox="0 0 40 64" aria-label="Damage">
      <rect class="z-susp" x="2" y="10" width="7" height="12" rx="2"/><rect class="z-susp" x="31" y="10" width="7" height="12" rx="2"/>
      <rect class="z-susp" x="2" y="44" width="7" height="12" rx="2"/><rect class="z-susp" x="31" y="44" width="7" height="12" rx="2"/>
      <rect class="z-body" x="7" y="16" width="26" height="44" rx="5"/>
      <rect class="z-front" x="7" y="3" width="26" height="15" rx="5"/></svg>`
    parent.appendChild(damage)
    this.damageEl = damage

    const fail = document.createElement('div')
    fail.className = 'hud-fail'
    parent.appendChild(fail)
    this.failEl = fail

    const restart = document.createElement('button')
    restart.className = 'hud-restart'
    restart.textContent = '↺'
    restart.setAttribute('aria-label', 'Restart')
    restart.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      e.preventDefault()
      this.onRestart()
    })
    parent.appendChild(restart)
    this.restartEl = restart

    const back = document.createElement('button')
    back.className = 'hud-back'
    back.textContent = 'MENU'
    back.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      e.preventDefault()
      this.onBack()
    })
    parent.appendChild(back)
    this.backEl = back
    const weather = document.createElement('div')
    weather.className = 'hud-weather'
    parent.appendChild(weather)
    this.weatherEl = weather
    this.els.push(speed, time, restart, back, weather, count, split, damage, fail)

    const fade = document.createElement('div')
    fade.className = 'fade'
    parent.appendChild(fade)
    this.fadeEl = fade

    if (debug) {
      const perf = document.createElement('div')
      perf.className = 'perf'
      parent.appendChild(perf)
      this.perfEl = perf
    } else this.perfEl = null
  }

  /** Hidden on the menu and in the editor. */
  setVisible(v: boolean): void {
    for (const e of this.els) e.style.visibility = v ? '' : 'hidden'
    this.finishEl.style.display = v && this.resultShown ? 'block' : 'none'
  }

  /** The back button's label: MENU, or EDIT when test-driving from the editor. */
  setBackLabel(label: string): void {
    this.backEl.textContent = label
  }

  /** The restart button (hidden in Championship: there's no retry). */
  setRestartVisible(v: boolean): void {
    this.restartEl.style.display = v ? '' : 'none'
  }

  /** Today's weather, under the timer. */
  setWeather(label: string): void {
    this.weatherEl.textContent = label
  }

  setSpeed(ms: number): void {
    const kmh = Math.round(ms * 3.6)
    if (kmh === this.shownSpeed) return
    this.shownSpeed = kmh
    this.speedEl.innerHTML = `${kmh}<span>km/h</span>`
  }

  /** Free Roam: the distance this drive where the Time usually is (km). */
  setDistance(m: number): void {
    const txt = `${(m / 1000).toFixed(2)} km`
    if (txt === this.shownTime) return
    this.shownTime = txt
    this.timeEl.textContent = txt
  }

  setTime(t: number): void {
    const txt = formatTime(t)
    if (txt !== this.shownTime) {
      this.shownTime = txt
      this.timeEl.textContent = txt
    }
  }

  /** Countdown: 3, 2, 1, then GO! for a moment after the start (`beat` 0, `sinceGo` seconds after). */
  setCountdown(counting: boolean, beat: number, sinceGo: number): void {
    const txt = counting ? String(beat) : sinceGo < 0.8 && beat === 0 && sinceGo > 0 ? 'GO!' : ''
    if (txt === this.shownCount) return
    this.shownCount = txt
    this.countEl.textContent = txt
    this.countEl.className = 'hud-count' + (txt ? ' on' : '') + (txt === 'GO!' ? ' go' : '')
  }

  /** A split pop-up under the Time for about 2 s: green ahead of the best, red behind. */
  showSplit(index: number, split: Split, place = 0): void {
    const d = split.delta
    const cls = d === null ? '' : d < 0 ? 'ahead' : 'behind'
    this.splitEl.innerHTML =
      `<span>SPLIT ${index + 1}</span> ${formatTime(split.time)}${d === null ? '' : ` <em class="${cls}">${formatDelta(d)}</em>`}` +
      (place ? ` <span class="place">${ordinal(place)}</span>` : '')
    this.splitEl.classList.add('on')
    this.splitTimer = 2
  }

  /** Per frame: times out the split and Failure pop-ups. */
  tick(dt: number): void {
    if (this.failTimer > 0) {
      this.failTimer -= dt
      if (this.failTimer <= 0) this.failEl.classList.remove('on')
    }
    if (this.splitTimer <= 0) return
    this.splitTimer -= dt
    if (this.splitTimer <= 0) this.splitEl.classList.remove('on')
  }

  /** The Damage indicator (Championship): each zone 0..1, or null to hide it. */
  setDamage(d: { front: number; susp: number; body: number } | null): void {
    const key = d ? `${d.front.toFixed(2)}|${d.susp.toFixed(2)}|${d.body.toFixed(2)}` : ''
    if (key === this.shownDamage) return
    this.shownDamage = key
    this.damageEl.style.display = d ? '' : 'none'
    if (!d) return
    const tint = (v: number) => `rgb(255, ${Math.round(250 - 180 * v)}, ${Math.round(245 - 200 * v)})`
    this.damageEl.querySelectorAll<SVGElement>('.z-front').forEach((e) => (e.style.fill = tint(d.front)))
    this.damageEl.querySelectorAll<SVGElement>('.z-susp').forEach((e) => (e.style.fill = tint(d.susp)))
    this.damageEl.querySelectorAll<SVGElement>('.z-body').forEach((e) => (e.style.fill = tint(d.body)))
  }

  /** A Failure pop-up (PUNCTURE!, OVERHEATING! …) for a few seconds. */
  showFailure(text: string): void {
    this.failEl.textContent = text
    this.failEl.classList.add('on')
    this.failTimer = 2.8
  }

  /** Finish screen: Time, best, difference, NEW BEST, Conditions; RETRY and MENU. */
  showFinish(r: RunResult, conditions: string, backLabel: string): void {
    const delta =
      r.delta === null ? '' : `<span class="row">BEST ${formatTime(r.best!)} <em class="${r.delta < 0 ? 'ahead' : 'behind'}">${formatDelta(r.delta)}</em></span>`
    this.showResult(
      `<b>${r.newBest ? '<i class="new">NEW BEST</i>' : 'STAGE COMPLETE'}</b>` +
        `<div class="big">${formatTime(r.time)}</div>${delta}<small>${conditions}</small>`,
      backLabel,
    )
  }

  /** CRASHED screen: how far you got; RETRY and MENU. */
  showCrashed(distance: number, length: number, backLabel: string): void {
    const pct = Math.round((100 * distance) / Math.max(1, length))
    this.showResult(
      `<b class="crash">CRASHED</b><div class="big">${(distance / 1000).toFixed(2)} km</div><small>${pct}% of the Stage</small>`,
      backLabel,
    )
  }

  hideResult(): void {
    this.failEl.classList.remove('on')
    this.failTimer = 0
    this.resultShown = false
    this.finishEl.style.display = 'none'
    this.splitEl.classList.remove('on')
    this.splitTimer = 0
  }

  private showResult(body: string, backLabel: string): void {
    this.resultShown = true
    this.finishEl.innerHTML = `${body}<div class="btns"><button data-a="back">${backLabel}</button><button data-a="retry" class="retry">RETRY</button></div>`
    this.finishEl.style.display = 'block'
  }

  setFade(opacity: number): void {
    this.fadeEl.style.opacity = opacity.toFixed(3)
  }

  /** Debug telemetry line (timing lives in the FPS meter). Updated twice a second. */
  perf(frameMs: number, extra: string): void {
    if (!this.perfEl) return
    this.acc += frameMs
    if (this.acc < 500) return
    this.perfEl.textContent = extra
    this.acc = 0
  }
}
