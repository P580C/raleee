/**
 * Championship screens (DOM overlays in the 80s rally style): the list of Championships, a preview with
 * ENTER, the hub between Rounds (next Round, standings, money), the car shop, the live time sheet with
 * SKIP, the Round result, the final standings, and the "leave this Round?" confirm.
 */
import type { CarDef } from '../cars'
import type { ChampionshipDef, ChampionshipSession, RoundOutcome, RoundRun, Standing } from '../sim/championship'
import { DAMAGE_ZONES, type DamageZone, type FailureKind } from '../sim/damage'
import { conditionsLabel, formatTime, ordinal } from './hud'
import { escapeHtml } from './menu'

export interface ChampionshipUiActions {
  /** Back to the main menu. */
  menu(): void
  /** Start the next Round (load its Stage and drive). */
  startRound(): void
  /** SKIP on the time sheet: fast-forward the rest of the Round. */
  skip(): void
  /** CONTINUE on the finished time sheet: score the Round. */
  closeRound(): void
  /** Leave the Round part-way (after confirming). */
  retire(): void
  /** Keep driving (the confirm was cancelled). */
  resume(): void
}

const money = (n: number) => `£${n.toLocaleString('en-GB')}`

const ZONE_LABEL: Record<DamageZone, [string, string]> = {
  front: ['FRONT', 'power'],
  susp: ['SUSPENSION', 'handling'],
  body: ['BODY', 'looks only'],
}
const FAIL_TAG: Record<FailureKind, string> = {
  puncture: 'PUNCTURE',
  overheating: 'HOT',
  stuckGear: 'GEAR',
  suspension: 'SUSP',
  lights: 'LIGHTS',
}

export class ChampionshipUi {
  private readonly el: HTMLDivElement
  private sheetAcc = 0
  /** What the time sheet shows now, so a refresh only touches what changed. */
  private sheetRows = ''
  private sheetActions = ''

  constructor(
    parent: HTMLElement,
    private readonly session: ChampionshipSession,
    private readonly cars: readonly CarDef[],
    private readonly stageName: (id: string) => string,
    private readonly act: ChampionshipUiActions,
  ) {
    const el = document.createElement('div')
    el.className = 'champ'
    el.style.display = 'none'
    el.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true })
    el.addEventListener('click', (e) => {
      const b = (e.target as Element).closest('[data-a]') as HTMLElement | null
      if (b && !(b as HTMLButtonElement).disabled) this.onAction(b.dataset.a!, b.dataset.v ?? '')
    })
    parent.appendChild(el)
    this.el = el
  }

  get visible(): boolean {
    return this.el.style.display !== 'none'
  }

  hide(): void {
    this.el.style.display = 'none'
    this.el.className = 'champ'
  }

  // ── Screens ─────────────────────────────────────────────

  /** Every Championship: Class, Rounds, locked / open / in progress. */
  showList(): void {
    const s = this.session
    const cur = s.current
    const cards = s.championships
      .map((d) => {
        const locked = !s.isUnlocked(d.id)
        const status = cur?.id === d.id ? 'IN PROGRESS' : locked ? `LOCKED · PODIUM IN ${escapeHtml(s.def(d.unlockedBy!)?.name ?? '')}` : 'OPEN'
        return `<button class="champ-card${locked ? ' locked' : ''}${cur?.id === d.id ? ' cur' : ''}" data-a="preview" data-v="${d.id}">
          <b>${escapeHtml(d.name)}</b><small>${escapeHtml(d.carClass)} · ${d.rounds.length} ROUNDS · WIN ${money(d.prizes[0] ?? 0)}</small><em>${status}</em></button>`
      })
      .join('')
    this.show(
      'list',
      `<h2>CHAMPIONSHIP</h2>${this.moneyBar()}<div class="champ-list">${cards}</div>
       <div class="champ-actions"><button data-a="menu">MENU</button><button data-a="shop">CAR SHOP</button>${
         cur ? `<button class="go" data-a="hub">RESUME</button>` : ''
       }</div>`,
    )
  }

  /** A Championship's Rounds, prize money and field; ENTER with an owned car of its Class. */
  showPreview(id: string): void {
    const s = this.session
    const d = s.def(id)
    if (!d) return this.showList()
    const cur = s.current
    const rounds = d.rounds
      .map((r, i) => `<li><span>R${i + 1}</span> ${escapeHtml(this.stageName(r.stage))} <small>${conditionsLabel(r.weather, r.timeOfDay)}</small></li>`)
      .join('')
    const field = d.field.map((f) => escapeHtml(f.name)).join(' · ')
    const owned = this.cars.filter((c) => s.owns(c.id) && c.carClass === d.carClass)
    let entry: string
    if (cur?.id === d.id) entry = `<button data-a="abandon">ABANDON</button><button class="go" data-a="hub">RESUME</button>`
    else if (!s.isUnlocked(d.id)) entry = `<p class="note">Finish on the podium of ${escapeHtml(s.def(d.unlockedBy!)?.name ?? '')} to unlock.</p>`
    else if (cur) entry = `<p class="note">Finish or abandon ${escapeHtml(cur.name)} first.</p>`
    else if (!owned.length) entry = `<p class="note">Needs a ${escapeHtml(d.carClass)} car.</p><button class="go" data-a="shop">CAR SHOP</button>`
    else entry = owned.map((c) => `<button class="go" data-a="enter" data-v="${d.id}|${c.id}">ENTER · ${escapeHtml(c.name)}</button>`).join('')
    this.show(
      'preview',
      `<h2>${escapeHtml(d.name)}</h2><p class="sub">${escapeHtml(d.carClass)} CLASS</p>
       <h3>ROUNDS</h3><ol class="champ-rounds">${rounds}</ol>
       <h3>PRIZE MONEY</h3><p class="prizes">1ST ${money(d.prizes[0] ?? 0)} · 2ND ${money(d.prizes[1] ?? 0)} · 3RD ${money(d.prizes[2] ?? 0)}</p>
       <h3>THE FIELD</h3><p class="field">${field}</p>
       <div class="champ-actions"><button data-a="list">BACK</button>${entry}</div>`,
    )
  }

  /** Between Rounds: the next Round, standings and money. */
  showHub(): void {
    const s = this.session
    const d = s.current
    const r = s.nextRound
    if (!d || !r) return this.showList()
    const n = s.progress.season!.round
    this.show(
      'hub',
      `<h2>${escapeHtml(d.name)}</h2>${this.moneyBar()}
       <div class="champ-next"><small>ROUND ${n + 1} OF ${d.rounds.length}</small><b>${escapeHtml(this.stageName(r.stage))}</b><em>${conditionsLabel(r.weather, r.timeOfDay)}</em></div>
       <h3>REPAIRS</h3>${this.repairs()}
       <h3>STANDINGS</h3>${this.standingsTable(s.standings())}
       <div class="champ-actions"><button data-a="list">BACK</button><button data-a="shop">SHOP</button><button class="go" data-a="start">START ROUND</button></div>`,
    )
  }

  /** Buy cars with prize money. */
  showShop(): void {
    const s = this.session
    const rows = this.cars
      .map((c) => {
        const own = s.owns(c.id)
        const afford = s.progress.money >= c.price
        return `<div class="shop-row"><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.carClass)} CLASS</small>${
          own ? '<em>OWNED</em>' : `<button class="go" data-a="buy" data-v="${c.id}" ${afford ? '' : 'disabled'}>BUY ${money(c.price)}</button>`
        }</div>`
      })
      .join('')
    this.show(
      'shop',
      `<h2>CAR SHOP</h2>${this.moneyBar()}<div class="shop">${rows}</div>
       <div class="champ-actions"><button data-a="${s.current ? 'hub' : 'list'}">BACK</button></div>`,
    )
  }

  /** The live time sheet after you finish or Crash: SKIP while cars are out, CONTINUE when done. */
  showSheet(run: RoundRun): void {
    this.sheetAcc = 1
    this.updateSheet(run, 0)
  }

  /** Refresh the live time sheet (a few times a second). */
  updateSheet(run: RoundRun, dt: number): void {
    this.sheetAcc += dt
    if (this.sheetAcc < 0.25) return
    this.sheetAcc = 0
    const rows = run
      .sheet()
      .map((r) => {
        const status =
          r.status === 'finished'
            ? r.gap
              ? `+${r.gap.toFixed(2)}`
              : formatTime(r.time)
            : r.status === 'crashed'
              ? `CRASHED ${(r.distance / 1000).toFixed(2)} km`
              : r.status === 'running'
                ? 'ON STAGE'
                : 'WAITING'
        const tags = r.failures.map((f) => `<i class="fail-tag">${FAIL_TAG[f]}</i>`).join('')
        return `<tr class="${r.isPlayer ? 'me' : ''} ${r.status}"><td>${r.place || ''}</td><td>${escapeHtml(r.name)}${tags}</td><td>${status}</td></tr>`
      })
      .join('')
    const done = run.phase === 'done'
    const actions = done ? '<button class="go" data-a="close">CONTINUE</button>' : '<button class="go" data-a="skip">SKIP</button>'
    // Patch only what changed: replacing the button under a finger swallows the tap.
    const table = this.el.querySelector<HTMLElement>('table.sheet')
    const bar = this.el.querySelector<HTMLElement>('.champ-actions')
    if (this.el.classList.contains('champ-sheet') && this.el.style.display !== 'none' && table && bar) {
      if (rows !== this.sheetRows) table.innerHTML = rows
      if (actions !== this.sheetActions) bar.innerHTML = actions
    } else {
      this.show('sheet', `<h2>TIME SHEET</h2><table class="sheet">${rows}</table><div class="champ-actions">${actions}</div>`)
    }
    this.sheetRows = rows
    this.sheetActions = actions
  }

  /** Your place, points and prize, then the standings. */
  showResult(o: RoundOutcome): void {
    const me = o.order.indexOf('player')
    const pts = o.points.player ?? 0
    const prize = o.prizes.player ?? 0
    this.show(
      'result',
      `<h2>ROUND RESULT</h2>
       <div class="champ-place"><b>${ordinal(me + 1)}</b><small>+${pts} POINTS · +${money(prize)}</small></div>
       <h3>STANDINGS</h3>${this.standingsTable(o.standings)}
       <div class="champ-actions"><button class="go" data-a="${o.finished ? 'final' : 'hub'}">CONTINUE</button></div>`,
    )
    this.lastOutcome = o
  }

  /** The end of the Championship: final standings, the podium and what it unlocked. */
  showFinal(o: RoundOutcome): void {
    const podium = o.standings
      .slice(0, 3)
      .map((st, i) => `<div class="p${i + 1}${st.isPlayer ? ' me' : ''}"><small>${ordinal(i + 1)}</small><b>${escapeHtml(st.name)}</b><em>${st.points}</em></div>`)
      .join('')
    const unlocked = o.unlocked.map((id) => this.session.def(id)).filter((d): d is ChampionshipDef => !!d)
    const unlockNote = unlocked.length
      ? `<p class="note good">Unlocked: ${unlocked.map((d) => `${escapeHtml(d.name)} (${escapeHtml(d.carClass)} class)`).join(', ')}</p>`
      : o.finalPlace > 3
        ? '<p class="note">Finish on the podium to unlock the next Championship.</p>'
        : ''
    this.show(
      'final',
      `<h2>FINAL STANDINGS</h2><p class="sub">YOU FINISHED ${ordinal(o.finalPlace)}</p><div class="podium">${podium}</div>${unlockNote}
       <h3>STANDINGS</h3>${this.standingsTable(o.standings)}
       <div class="champ-actions"><button class="go" data-a="list">DONE</button></div>`,
    )
  }

  /** "Leave this Round?": it counts as a Crash where you are. */
  confirmRetire(): void {
    this.show(
      'confirm',
      `<h2>LEAVE THE ROUND?</h2><p class="note">It counts as a Crash where you are now. There are no retries in Championship.</p>
       <div class="champ-actions"><button data-a="resume">KEEP DRIVING</button><button class="go" data-a="retire">LEAVE</button></div>`,
    )
  }

  // ── Internals ───────────────────────────────────────────

  private lastOutcome: RoundOutcome | null = null

  private show(kind: string, html: string): void {
    this.el.className = `champ champ-${kind}`
    this.el.innerHTML = `<div class="champ-panel">${html}</div>`
    this.el.style.display = ''
  }

  /** Each zone's Damage and the price to repair it (all or nothing). */
  private repairs(): string {
    const s = this.session
    const d = s.damageOf()
    return `<div class="repairs">${DAMAGE_ZONES.map((z) => {
      const [name, what] = ZONE_LABEL[z]
      const price = s.repairQuote(z)
      const pct = Math.round(d[z] * 100)
      const action =
        d[z] <= 0
          ? '<em>OK</em>'
          : `<button class="go" data-a="repair" data-v="${z}" ${s.progress.money >= price ? '' : 'disabled'}>REPAIR ${money(price)}</button>`
      return `<div class="repair-row"><b>${name} ${pct}%</b><small>${what}</small><div class="bar"><i style="width:${pct}%"></i></div>${action}</div>`
    }).join('')}</div>`
  }

  private moneyBar(): string {
    return `<p class="champ-money">${money(this.session.progress.money)}</p>`
  }

  private standingsTable(st: Standing[]): string {
    return `<table class="standings">${st
      .map((r, i) => `<tr class="${r.isPlayer ? 'me' : ''}"><td>${i + 1}</td><td>${escapeHtml(r.name)}</td><td>${r.points}</td></tr>`)
      .join('')}</table>`
  }

  private onAction(a: string, v: string): void {
    const s = this.session
    switch (a) {
      case 'menu':
        return this.act.menu()
      case 'list':
        return this.showList()
      case 'preview':
        return this.showPreview(v)
      case 'hub':
        return this.showHub()
      case 'shop':
        return this.showShop()
      case 'buy':
        s.buy(v)
        return this.showShop()
      case 'enter': {
        const [champ, car] = v.split('|')
        if (!s.entryProblem(champ, car)) s.enter(champ, car)
        return this.showHub()
      }
      case 'abandon':
        s.abandon()
        return this.showList()
      case 'repair':
        s.repair(v as DamageZone)
        return this.showHub()
      case 'start':
        return this.act.startRound()
      case 'skip':
        return this.act.skip()
      case 'close':
        return this.act.closeRound()
      case 'final':
        if (this.lastOutcome) return this.showFinal(this.lastOutcome)
        return this.showList()
      case 'retire':
        return this.act.retire()
      case 'resume':
        return this.act.resume()
    }
  }
}
