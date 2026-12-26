// The Explorer's view in its link (#/model/<run_id>?…): what is shown and how, so a copied link reproduces the view.
// Panel sizes are a personal preference and stay out of it (panels.ts, local storage).
//   style   cascade | sbgn             the network band's drawing (default cascade)
//   net     open | closed              the network band (default closed)
//   plots   open | closed              the curves (default open); never closed together with the band
//   knobs   open | closed              the knobs panel (default open; closed: a rail)
//   t       a time ≥ 0, the run's unit the playhead (default: the page's, the end of the run)
//   cp      1                          change points shown (F8)
//   dd      1                          the dose response as change from as fitted (Δ); only with a dose response on
//   scale   log2                       the page's scale (scale.ts): log2 fold change; fold change is the default, left out
//   lx      1                          log x: the curves' and the scrubber's time on a log axis, log(1 + (t − t0) / t₁)
//   ly      1                          log y: the curves' values on a log10 axis (fold change only; a value ≤ 0 is not drawn)
//   entity  an entity id of the export, or a model id   the entity whose curves are chosen
//   view    changed | all              the cards: of the nodes your change moved, or of every node (default chosen:
//                                      the chosen entity's, left out)
//   derived 1                          the derived (ptmcurve) curves drawn on the cards
//   sim     k[:pool]                   similar curves, top k (F10); k clamped to 1–20, pool model | measured | both
//                                      (default model, left out: `sim=5` is model, `sim=5:both` is written out)
//   zen     1 | flow                   Zen mode (H2): 1 its Orbit, flow its Flow (σ, H3)
//   zknobs  open | closed              Zen's own knobs panel (default open; closed: a rail), apart from the Explorer's
//                                      knobs; kept while Zen is left, for its next opening
//   x       scenario.ts encode()       the changes (decoded against the run's knobs.json by the page)
import type { CurveView } from './cards'
import type { NetStyle } from './netFrame'
import { DEFAULT_SCALE, type ViewScale } from './scale'

export type Shown = 'open' | 'closed'
/** A source of the similar curves a page draws (topk.ts matchSources): its study's or its run's licence record, and
 *  the similarity files their curves are in. Here, so that the page needs nothing of topk.ts. */
export interface MatchSource {
  scope: 'study' | 'run'
  key: string
  files: string[]
}

export type SimPool = 'model' | 'measured' | 'both'

export interface ExploreState {
  style: NetStyle
  net: Shown
  plots: Shown
  knobs: Shown
  /** null: the page's default time */
  t: number | null
  cp: boolean
  /** the Δ view of the dose response; dropped when no dose response is on */
  dd: boolean
  /** the scale of every curve the page draws (scale.ts) */
  scale: ViewScale
  /** log x: time on a log axis (the curves and the scrubber) */
  lx: boolean
  /** log y: the curves' values on a log axis; only on fold change (log2 fold change is already a log) */
  ly: boolean
  entity: string | null
  /** whose cards the curves show: the chosen entity's, the nodes your change moved, or every node */
  view: CurveView
  /** the derived (ptmcurve) chip */
  derived: boolean
  /** null: similar curves off */
  sim: { k: number; pool: SimPool } | null
  zen: boolean
  /** Zen's animation: Orbit, or Flow (σ); a link's zen=flow, zen=1 is Orbit */
  flow: boolean
  /** Zen's knobs panel, its own fold (the Explorer's `knobs` stays as it was) */
  zknobs: Shown
  /** the `x=` text as it is in the link; null: no change */
  x: string | null
}

export const DEFAULT_STATE: ExploreState = { style: 'cascade', net: 'closed', plots: 'open', knobs: 'open', t: null, cp: false, dd: false, scale: DEFAULT_SCALE, lx: false, ly: false, entity: null, view: 'chosen', derived: false, sim: null, zen: false, flow: false, zknobs: 'open', x: null }
export const K_MIN = 1
export const K_MAX = 20
export const POOLS: readonly SimPool[] = ['model', 'measured', 'both']
export const DEFAULT_POOL: SimPool = 'model'
/** k of a view that turns similar curves on (its control's first value) */
export const K_DEFAULT = 5

/**
 * The view a link's parameters give. A value the page cannot use is left out (the default stands) and named in
 * `dropped`, in words, for the page's notice; k is clamped to 1–20; a link that closes both the band and the curves
 * shows the curves.
 */
export function readState(params: Record<string, string>, dropped: string[] = []): ExploreState {
  const s: ExploreState = { ...DEFAULT_STATE }
  const has = (k: string) => Object.hasOwn(params, k)
  const choose = <T extends string>(k: string, of: readonly T[], words: string): T | undefined => {
    if (!has(k)) return undefined
    if ((of as readonly string[]).includes(params[k])) return params[k] as T
    dropped.push(`${k}=${params[k]} (not ${words})`)
    return undefined
  }
  const flag = (k: string): boolean => {
    if (!has(k)) return false
    if (params[k] === '1') return true
    dropped.push(`${k}=${params[k]} (not 1)`)
    return false
  }
  s.style = choose('style', ['cascade', 'sbgn'] as const, 'cascade or sbgn') ?? s.style
  s.net = choose('net', ['open', 'closed'] as const, 'open or closed') ?? s.net
  s.plots = choose('plots', ['open', 'closed'] as const, 'open or closed') ?? s.plots
  s.knobs = choose('knobs', ['open', 'closed'] as const, 'open or closed') ?? s.knobs
  if (has('t')) {
    const t = params.t.trim() === '' ? NaN : Number(params.t)
    if (Number.isFinite(t) && t >= 0) s.t = t
    else dropped.push(`t=${params.t} (not a time of 0 or more)`)
  }
  s.cp = flag('cp')
  s.dd = flag('dd')
  s.scale = choose('scale', ['fc', 'log2'] as const, 'fc or log2') ?? s.scale
  s.lx = flag('lx')
  s.ly = flag('ly')
  if (s.ly && s.scale === 'log2') {
    s.ly = false
    dropped.push('ly=1 (log2 fold change is already on a log scale)')
  }
  if (has('entity') && params.entity !== '') s.entity = params.entity
  s.view = choose('view', ['chosen', 'changed', 'all'] as const, 'chosen, changed or all') ?? s.view
  s.derived = flag('derived')
  if (has('sim')) s.sim = readSim(params.sim, dropped)
  if (has('zen') && params.zen === 'flow') {
    s.zen = true
    s.flow = true
  } else if (has('zen') && params.zen !== '1') dropped.push(`zen=${params.zen} (not 1 or flow)`)
  else s.zen = has('zen')
  s.zknobs = choose('zknobs', ['open', 'closed'] as const, 'open or closed') ?? s.zknobs
  if (has('x') && params.x !== '') s.x = params.x
  // without any change there is no dose response, so no Δ of it (a change without one: the page decodes it, withDelta)
  if (s.dd && s.x === null) {
    s.dd = false
    dropped.push('dd=1 (no dose response is on)')
  }
  if (s.net === 'closed' && s.plots === 'closed') {
    s.plots = 'open'
    dropped.push('plots=closed (the band and the curves cannot both be closed, so the curves are shown)')
  }
  return s
}

function readSim(text: string, dropped: string[]): ExploreState['sim'] {
  const m = /^(-?\d+)(?::(.*))?$/.exec(text)
  if (!m) {
    dropped.push(`sim=${text} (not k or k:pool)`)
    return null
  }
  const why: string[] = []
  const asked = Number(m[1])
  const k = Math.min(Math.max(asked, K_MIN), K_MAX)
  if (k !== asked) why.push(`k ${asked} is outside ${K_MIN}–${K_MAX}, so ${k} is used`)
  let pool: SimPool = DEFAULT_POOL
  if (m[2] !== undefined) {
    if ((POOLS as readonly string[]).includes(m[2])) pool = m[2] as SimPool
    else why.push(`pool ${m[2]} is not model, measured or both, so ${DEFAULT_POOL} is used`)
  }
  if (why.length) dropped.push(`sim=${text}: ${why.join('; ')}`)
  return { k, pool }
}

/** The view with Δ only while a dose response is on (`dosed`: the page's decoded change has one). */
export function withDelta(s: ExploreState, dosed: boolean): ExploreState {
  return dosed || !s.dd ? s : { ...s, dd: false }
}

/** The view in another model's link: without your change (it is made on one model's knobs) and so without the Δ
 *  view, and Chosen in place of Changed (the cards of the nodes a change moves: with none, there would be none). */
export function leaveChange(s: ExploreState): ExploreState {
  return { ...s, x: null, dd: false, view: s.view === 'changed' ? 'chosen' : s.view }
}

/** The view a shared link holds: the link's, at the time shown (while playing the link's t is the last one let go,
 *  behind the playhead); the end of the run (the page's default) is left out. `t`, `end`: null before the run's times
 *  are known (the link's own t then stands). */
export function shareState(s: ExploreState, t: number | null, end: number | null): ExploreState {
  if (t === null || end === null) return s
  return { ...s, t: t === end ? null : +t.toPrecision(6) }
}

/** The query of a view (without "?"): only what differs from the defaults, always in the same order. */
export function writeState(s: ExploreState): string {
  const q = new URLSearchParams()
  if (s.entity !== null) q.set('entity', s.entity)
  if (s.view !== DEFAULT_STATE.view) q.set('view', s.view)
  if (s.derived) q.set('derived', '1')
  if (s.style !== DEFAULT_STATE.style) q.set('style', s.style)
  if (s.net !== DEFAULT_STATE.net) q.set('net', s.net)
  if (s.plots !== DEFAULT_STATE.plots) q.set('plots', s.plots)
  if (s.knobs !== DEFAULT_STATE.knobs) q.set('knobs', s.knobs)
  if (s.t !== null) q.set('t', String(s.t))
  if (s.cp) q.set('cp', '1')
  if (s.dd) q.set('dd', '1')
  if (s.scale !== DEFAULT_STATE.scale) q.set('scale', s.scale)
  if (s.lx) q.set('lx', '1')
  if (s.ly) q.set('ly', '1')
  if (s.sim) q.set('sim', s.sim.pool === DEFAULT_POOL ? String(s.sim.k) : `${s.sim.k}:${s.sim.pool}`)
  if (s.zen) q.set('zen', s.flow ? 'flow' : '1')
  if (s.zknobs !== DEFAULT_STATE.zknobs) q.set('zknobs', s.zknobs)
  if (s.x !== null) q.set('x', s.x)
  return q.toString()
}
