// Similar: top k in the Explorer's curves (the spec's "Similar: top k"). The pool picks which of a card's curves is the
// query, and so the kind of its matches: the comparison rules (FORMAT.md "similarity/", docs/atlas/index.md "Similar
// curves") never put a model curve in a pool with a measured one, so a model query can only find model curves.
// - model: the card's model curve. Your change, when there is one: its knots taken as atlas-build takes a curve's
//   (liveKnots), resampled onto the index's R points (similarity/index.json `resolution`) and searched live with
//   atlas-core's kernels over the S points of each shared range (`grid`, `min_overlap`), the curves of its own study
//   and entity left out, exactly as the index was built. Otherwise as fitted, the run's stored curve, answered from the
//   precomputed index (20 per curve: topk.i32, topk.f32).
// - measured: the card's measured curves (one per replicate, in the run's study), from the index; their lists merged,
//   each curve once at its smaller distance (the replicates share one pool, so one unit).
// - both: the k nearest of each, never ranked against each other (their value types differ).
// A match is drawn over the range it was compared on, at the grid points of that comparison, as atlas-core resampled
// it, on the card's scale (scale.ts); its distance stays on its value type, in noise units where both noises are known
// and "unscaled" otherwise. Derived (ptmcurve) curves are not a pool here. Fewer than k comparable curves: what there
// is, said as "n of k". A live search starts only for a change let go and simulated (never while a slider moves), at
// most once per card for it (TopKSearches); a newer change cancels the older's. Never part of Zen mode: only the curves
// panel (Curves.svelte and its cards) imports this module.
import { isMinutes, LAYER_KIND } from '../compute/residuals'
import type { Entity } from '../data/types'
import type { SimilarityData } from '../similarity/data'
import { compareQuery, isAbortError, liveKnots, liveQuery, rowValue, sharedGrid, type Distancer } from '../similarity/search'
import type { AtlasCore } from '../wasm/atlas-core'
import type { CardCurves, Pt } from './cards'
import { kindOf, toView, type ViewScale } from './scale'
import { K_DEFAULT, K_MAX, K_MIN, type SimPool, type MatchSource } from './url'

/** k as the page uses it: a whole number from 1 to 20 (a value that is not a number: the default, 5). */
export function clampK(k: number): number {
  if (!Number.isFinite(k)) return K_DEFAULT
  return Math.min(K_MAX, Math.max(K_MIN, Math.trunc(k)))
}

/** A curve that is not in the index, searched live: its kind and value type pick its pool (scaled where its noise is
 *  known); its own study and entity are left out of the candidates. Times in minutes; a NaN value is no value. */
export interface LiveCurve {
  kind: string
  valueType: string | null
  noise: number | null
  study: string | null
  entity: string
  times: ArrayLike<number>
  values: ArrayLike<number>
  /** the times it had no value at, left out as the index leaves a missing value out */
  dropped?: number
}

/** A card's query: its model curve (a row of the index, your change live, or why neither) and its measured curves
 *  (rows of the index, or why none). */
export interface QueryCurve {
  model: { row: number } | { live: LiveCurve } | { none: string }
  /** the replicates of one pool; `leftOut`: replicates of another pool, how many and why, in words */
  measured: { rows: number[]; leftOut?: { count: number; why: string } } | { none: string }
}

export interface Match {
  /** its row in the index */
  row: number
  id: string
  /** model or measured (as the index names the kind of a curve) */
  kind: string
  entity: string | null
  /** the export's entity kind (ptm_site, protein, transcript); null where the curve's id does not say */
  entityKind: string | null
  study: string | null
  /** a model curve's run; null for a measured one */
  run_id: string | null
  valueType: string | null
  /** the distance, on its value type (never on the card's scale); a match without one is never made */
  distance: number
  /** in noise units (both noises known), else unscaled */
  scaled: boolean
  /** the S points it was compared at, in minutes (FORMAT.md "Shared grid"): where it is drawn */
  grid: number[]
  /** the range compared, in minutes: the ends of that grid (its words) */
  range: [number, number]
  /** answered from the precomputed index, or searched live */
  via: 'index' | 'live'
}

/** What topK searches with: the snapshot's similarity data, and atlas-core with a distancer for live queries (loaded
 *  on first use). */
export interface Searcher {
  data: SimilarityData
  engine: () => Promise<{ core: AtlasCore; distancer: Distancer }>
}

/** The export's entity kind of an index curve, from its id (`measured|<study>|<entity>|<kind>|…`,
 *  `model|<run>|<entity>|<layer>|…`, the layer joined as residuals.ts joins it); null where it does not say. */
function entityKindOf(data: SimilarityData, i: number): string | null {
  const c = data.index.curves
  const kind = c.kind[i]
  const head = `${kind}|${kind === 'model' ? c.source[i] : (c.study_key[i] ?? '')}|${c.entity_id[i] ?? ''}|`
  if (!c.id[i].startsWith(head)) return null
  const next = c.id[i].slice(head.length).split('|')[0]
  return kind === 'model' ? (LAYER_KIND[next] ?? null) : kind === 'measured' ? next || null : null
}

/** A neighbour as a match: compared with the query over the range they share; null without a distance. */
function matchOf(data: SimilarityData, row: number, dist: number, q: { t0: number; t1: number }, via: Match['via']): Match | null {
  if (!Number.isFinite(dist)) return null
  const c = data.curve(row)
  const grid = sharedGrid(q, c, data.index.grid, data.index.min_overlap)
  if (!grid) return null
  return {
    row, id: c.id, kind: c.kind, entity: c.entity_id, entityKind: entityKindOf(data, row), study: c.study_key, run_id: c.kind === 'model' ? c.source : null,
    valueType: c.value_type, distance: dist, scaled: data.poolOf(row).scaled, grid, range: [grid[0], grid[grid.length - 1]], via,
  }
}

const own = (m: (Match | null)[]) => m.filter((x): x is Match => x !== null)

/** A stored model curve's k nearest, from the precomputed index. */
function indexMatches(row: number, k: number, data: SimilarityData): Match[] {
  const q = data.curve(row)
  return own(data.precomputed(row).slice(0, k).map((n) => matchOf(data, n.row, n.dist, q, 'index')))
}

/** A curve that is not in the index, searched live with atlas-core over its pool; `signal` cancels it. */
async function liveMatches(live: LiveCurve, k: number, s: Searcher, signal?: AbortSignal): Promise<Match[]> {
  const { data } = s
  const knots = liveKnots(live.times, live.values)
  if ('left' in knots) return []
  const pool = data.pools.find((p) => p.kind === live.kind && p.value_type === live.valueType && p.scaled === (live.noise !== null))
  if (!pool) return []
  const { core, distancer } = await s.engine()
  const q = liveQuery(core, knots, data.r, live.noise)
  const c = data.index.curves
  const res = await compareQuery(data, core, distancer, q, (r) => c.study_key[r] === live.study && c.entity_id[r] === live.entity, [pool], { signal })
  return own(res.neighbours.slice(0, k).map((n) => matchOf(data, n.row, n.dist, q, 'live')))
}

function measuredMatches(part: QueryCurve['measured'], k: number, data: SimilarityData): Match[] {
  if ('none' in part) return []
  // each curve once, at its smaller distance to any replicate (a tie keeps the first replicate)
  const best = new Map<number, { dist: number; from: number }>()
  for (const r of part.rows)
    for (const n of data.precomputed(r)) {
      const was = best.get(n.row)
      if (Number.isFinite(n.dist) && (!was || n.dist < was.dist)) best.set(n.row, { dist: n.dist, from: r })
    }
  const sorted = [...best].sort((a, b) => a[1].dist - b[1].dist || a[0] - b[0]).slice(0, k)
  return own(sorted.map(([row, b]) => matchOf(data, row, b.dist, data.curve(b.from), 'index')))
}

/**
 * The k most similar curves of a card's query (k clamped to 1–20), by pool: model (the model curve's), measured (the
 * measured curves', merged) or both (k of each: the model ones, then the measured ones, never ranked together).
 */
export async function topK(query: QueryCurve, k: number, pool: SimPool, s: Searcher, signal?: AbortSignal): Promise<Match[]> {
  const n = clampK(k), part = query.model
  const model = pool === 'measured' || 'none' in part ? [] : 'row' in part ? indexMatches(part.row, n, s.data) : await liveMatches(part.live, n, s, signal)
  const measured = pool === 'model' ? [] : measuredMatches(query.measured, n, s.data)
  return [...model, ...measured]
}

/** What a card's live search is doing: waiting (a slider is held, or the change let go is being simulated), or why it
 *  failed; null: none, or its answer is in. */
export type LiveState = { waiting: true } | { failed: string } | null

/** A card's answer: its query, its matches (model, then measured) and its live search's state. */
export interface CardAnswer {
  key: string
  q: QueryCurve
  ms: Match[]
  live: LiveState
}

/**
 * The searches of one curves panel. The index answers at once, every time. A live search (your change) starts only for
 * a change that may be searched (`change` its share-link text, '' for none; null while a slider is held or the change
 * let go is still being simulated: none starts then), and at most once per card for that change and k; a newer change
 * or k, or a slider held again, cancels the older's searches (compareQuery's signal: jobs not yet at a worker are never sent, an answer still
 * running is dropped unread). A live search that fails is said on its card only, and tried again on the next answer;
 * the index answers stay.
 */
export class TopKSearches {
  /** the live searches started, each one card's for one change and k */
  started = 0
  private at: string | null = null
  private live = new Map<string, Promise<Match[]>>()
  private ac = new AbortController()
  constructor(readonly s: Searcher) {}

  async answer(cards: readonly (CardQueryInput & { key: string })[], o: { k: number; pool: SimPool; change: string | null; runId: string; studyKey: string; timeUnit: string | null }): Promise<CardAnswer[]> {
    const k = clampK(o.k), data = this.s.data
    // a newer change or k, or a slider held again: the searches still running are for a change no longer shown
    const at = o.change === null ? null : `${o.change}\u0000${k}`
    if (at !== this.at) {
      this.ac.abort()
      this.ac = new AbortController()
      this.live = new Map()
      this.at = at
    }
    // this answer's own: a newer one replaces both while this one waits
    const searched = this.live, signal = this.ac.signal
    const out: CardAnswer[] = []
    for (const c of cards) {
      const q = cardQuery(c, { data, runId: o.runId, studyKey: o.studyKey, timeUnit: o.timeUnit })
      const part = q.model
      let model: Match[] = []
      let live: LiveState = null
      if (o.pool !== 'measured' && !('none' in part)) {
        if ('row' in part) model = indexMatches(part.row, k, data)
        else if (o.change === null) live = { waiting: true }
        else {
          let p = searched.get(c.key)
          if (!p) {
            this.started++
            p = liveMatches(part.live, k, this.s, signal)
            searched.set(c.key, p)
          }
          try {
            model = await p
          } catch (e) {
            if (isAbortError(e)) throw e
            if (searched.get(c.key) === p) searched.delete(c.key)
            live = { failed: (e as Error).message }
          }
        }
      }
      out.push({ key: c.key, q, ms: [...model, ...(o.pool === 'model' ? [] : measuredMatches(q.measured, k, data))], live })
    }
    return out
  }
}

// ------------------------------------------------------------------ a card's query
/** What cardQuery needs of a card (cards.ts CardCurves). */
export type CardQueryInput = Pick<CardCurves, 'entityId' | 'entityKind' | 'changedStored'>

const LEFT_OUT = 'a flat curve, or one with one time, is left out'
const LIVE_LEFT: Record<'no point' | 'single time' | 'not increasing' | 'flat', string> = {
  'no point': 'your change has no value here',
  'single time': 'your change has a value at one time only, and curves with one time are left out of the similarity index',
  'not increasing': 'your change’s times do not strictly increase, so it is not compared',
  flat: 'your change is flat here (all its values equal), and flat curves are left out of the similarity index',
}

/** The rows of each entity of the index, by entity id: built once per snapshot's similarity data (a card asks for its
 *  own entity's, never the whole index). */
const byEntity = new WeakMap<SimilarityData, Map<string, number[]>>()
function rowsOfEntity(data: SimilarityData, entity: string): number[] {
  let m = byEntity.get(data)
  if (!m) {
    m = new Map()
    const ids = data.index.curves.entity_id
    for (let i = 0; i < data.n; i++) {
      const e = ids[i]
      if (e === null) continue
      const list = m.get(e)
      if (list) list.push(i)
      else m.set(e, [i])
    }
    byEntity.set(data, m)
  }
  return m.get(entity) ?? []
}

/** The card's curves in the index, or your change to search live; for each part that has none, why, in words. */
export function cardQuery(card: CardQueryInput, c: { data: SimilarityData; runId: string; studyKey: string; timeUnit: string | null }): QueryCurve {
  const { data } = c
  if (!isMinutes(c.timeUnit)) {
    const why = `the run’s time unit is ${c.timeUnit ?? 'not stated'}, not minutes, and the similarity index is in minutes`
    return { model: { none: why }, measured: { none: why } }
  }
  const entity = card.entityId, kind = card.entityKind
  if (entity === null || kind === null)
    return {
      model: { none: 'this node has no entity of the export (a kinase’s or a TF’s activity), and the similarity index holds only curves that join one' },
      measured: { none: 'this node has no entity of the export (a kinase’s or a TF’s activity), so it has no measured curve' },
    }
  const cv = data.index.curves
  const mine = rowsOfEntity(data, entity).filter((i) => entityKindOf(data, i) === kind)
  const rows = (want: (i: number) => boolean) => mine.filter(want)

  let model: QueryCurve['model']
  const changed = card.changedStored
  if (changed && 'why' in changed) model = { none: changed.why }
  else if (changed) {
    // the value type the index gives the run's own model curves: "<stored unit> (<layer>)", the layer this entity kind's
    const pool = data.pools.find((p) => {
      const m = p.kind === 'model' && !p.scaled ? /^(.*) \(([^()]*)\)$/.exec(p.value_type ?? '') : null
      return !!m && m[1] === changed.unit && LAYER_KIND[m[2]] === kind
    })
    const knots = liveKnots(changed.times, changed.values)
    if ('left' in knots) model = { none: LIVE_LEFT[knots.left] }
    else if (!pool) model = { none: `no model curve of the similarity index is in your change’s value type (${changed.unit}, of a ${kind})` }
    else model = { live: { kind: 'model', valueType: pool.value_type, noise: null, study: c.studyKey, entity, times: knots.times, values: knots.values, dropped: knots.dropped } }
  } else {
    // as fitted: the run's stored curve of the fit (scenario fit, no condition; sample "best", else the first by name),
    // as residuals.ts fittedTrajectories picks it
    const tail = (i: number) => cv.id[i].split('|').slice(-2)
    const fit = rows((i) => cv.kind[i] === 'model' && cv.source[i] === c.runId && cv.condition[i] === null && ['fit', ''].includes(tail(i)[0]))
    const samples = [...new Set(fit.map((i) => tail(i)[1]))].sort()
    const pick = samples.includes('best') ? 'best' : samples[0]
    const row = fit.find((i) => tail(i)[1] === pick)
    model = row === undefined ? { none: `the run’s stored curve of this node is not in the similarity index (${LEFT_OUT})` } : { row }
  }

  // the replicates of one pool (the one most of them are in), so their distances share one unit; the others are said
  const reps = rows((i) => cv.kind[i] === 'measured' && cv.study_key[i] === c.studyKey)
  const byPool = new Map<number, number[]>()
  for (const r of reps) byPool.set(cv.pool[r], [...(byPool.get(cv.pool[r]) ?? []), r])
  const pools = [...byPool].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
  if (!pools.length) return { model, measured: { none: `no measured curve of ${entity} (${kind}) in study ${c.studyKey} is in the similarity index (${LEFT_OUT})` } }
  const poolWords = (pool: number) => {
    const p = data.pools.find((x) => x.pool === pool)
    return `${p?.value_type ?? 'value type not stated'}, ${p?.scaled ? 'noise known' : 'noise not known'}`
  }
  const others = pools.slice(1)
  const count = others.reduce((n, [, rs]) => n + rs.length, 0)
  const measured: QueryCurve['measured'] = { rows: pools[0][1] }
  if (count) {
    const kept = pools[0][1].length
    measured.leftOut = {
      count,
      why: `${count === 1 ? 'its pool' : 'their pools'} (${others.map(([pool]) => poolWords(pool)).join('; ')}) ${count === 1 ? 'is' : 'are'} not the compared ${kept === 1 ? 'replicate’s' : 'replicates’'} (${poolWords(pools[0][0])}), and curves of two pools are never compared together`,
    }
  }
  return { model, measured }
}

// ------------------------------------------------------------------ words
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
function nOfK(found: number, k: number): string {
  if (found >= k) return ''
  return found === 0 ? `; 0 of ${k}: no curve can be compared with it` : `; ${found} of ${k}: only ${plural(found, 'curve')} can be compared with it`
}

/** The card's lines about its similar curves: what each query is and where it is answered, how many were found of k, or
 *  why a part has none; a live search waiting or failed (`live`) is said as such. */
export function simWords(query: QueryCurve, matches: Match[], k: number, pool: SimPool, live: LiveState = null): string[] {
  const n = clampK(k)
  const out: string[] = []
  if (pool !== 'measured') {
    const part = query.model
    if ('none' in part) out.push(`no similar model curve: ${part.none}`)
    else if (live && 'waiting' in live) out.push('similar model curves: none yet for your change, which is searched after it is let go and simulated')
    else if (live) out.push(`no similar model curve: your change could not be searched in this browser (${live.failed})`)
    else {
      const found = matches.filter((m) => m.kind === 'model').length
      const dropped = 'live' in part && part.live.dropped ? `; ${plural(part.live.dropped, 'time')} without a value left out, as the index leaves them out` : ''
      out.push(`similar model curves: ${'live' in part ? 'to your change, searched live with atlas-core’s kernels' : 'to as fitted, from the index'}${dropped}${nOfK(found, n)}`)
    }
  }
  if (pool !== 'model') {
    const part = query.measured
    if ('none' in part) out.push(`no similar measured curve: ${part.none}`)
    else {
      const found = matches.filter((m) => m.kind === 'measured').length
      const left = part.leftOut ? `; ${plural(part.leftOut.count, 'replicate')} left out: ${part.leftOut.why}` : ''
      out.push(`similar measured curves: to the card’s measured values (${plural(part.rows.length, 'replicate')}), from the index${left}; your change does not change them${nOfK(found, n)}`)
    }
  }
  return out
}

const fmtDist = (d: number) => (d !== 0 && Math.abs(d) < 1e-3 ? d.toExponential(2) : String(+d.toPrecision(4)))
const fmtMin = (t: number) => String(+t.toPrecision(6))

/** A match's hover, in two lines: "similar: <entity> · <study> · distance <d> (noise units | unscaled) · compared <a>–<b>
 *  min", then its kind and value type, and that the distance is on it. */
export function hoverWords(m: Match, name: (entity: string | null, kind: string | null) => string | null): [string, string] {
  const who = name(m.entity, m.entityKind) ?? m.entity ?? 'no entity'
  return [
    `similar: ${who} · ${m.study ?? 'no study'} · distance ${fmtDist(m.distance)} (${m.scaled ? 'noise units' : 'unscaled'}) · compared ${fmtMin(m.range[0])}–${fmtMin(m.range[1])} min`,
    `${m.kind} curve${m.run_id ? ` of ${m.run_id}` : ''}, ${m.valueType ?? 'value type not stated'}; the distance is on that value type, whatever the card’s scale`,
  ]
}

/** An entity in words, as the export names it ("GENEP1 S5 phospho", "GENEP1 mRNA"); null where it names none. */
export function entityNamer(entities: Entity[]): (entity: string | null, kind: string | null) => string | null {
  const byKind = new Map(entities.map((e) => [`${e.entity_id}\u0000${e.entity_kind}`, e]))
  const byId = new Map<string, Entity>()
  for (const e of entities) if (!byId.has(e.entity_id)) byId.set(e.entity_id, e)
  return (id, kind) => {
    if (id === null) return null
    const e = (kind === null ? undefined : byKind.get(`${id}\u0000${kind}`)) ?? byId.get(id)
    const gene = e?.gene ?? e?.protein ?? null
    if (!e || !gene) return null
    const k = kind ?? e.entity_kind
    if (k === 'ptm_site') return [gene, `${e.residue ?? ''}${e.position ?? ''}`, e.ptm ?? ''].filter(Boolean).join(' ')
    return k === 'transcript' ? `${gene} mRNA` : k === 'protein' ? `${gene} protein` : gene
  }
}

// ------------------------------------------------------------------ drawing
export interface SimLine {
  match: Match
  kind: string
  /** the match as compared: at the S grid points of the range, on the card's scale (null: no value there) */
  pts: Pt[]
}

/** What a value type is for the page's scale: a model curve's is "<unit> (<layer>)". */
const valueKind = (m: Match) => kindOf(m.kind === 'model' ? (/^(.*) \([^()]*\)$/.exec(m.valueType ?? '')?.[1] ?? m.valueType) : m.valueType)

/** The matches' lines on the card's scale: each match's resampled row (atlas-core's, rows-*.f32) at the grid points it
 *  was compared at, put on the page's scale as the card's own lines of that kind are. */
export function simLines(matches: Match[], data: SimilarityData, view: ViewScale): SimLine[] {
  return matches.filter((m) => Number.isFinite(m.distance)).map((m) => {
    const c = data.curve(m.row), row = data.row(m.row), vk = valueKind(m)
    const pts = m.grid.map((t) => {
      const v = rowValue(row, c.t0, c.t1, t)
      return { t, y: vk === null ? (Number.isFinite(v) ? v : null) : toView(v, vk, view, null).v }
    })
    return { match: m, kind: m.kind, pts }
  })
}

/** How near two lines must be, in px, to be one to the eye: about the as-fitted line's width (1.8 px). */
export const SEEN_TOL = 2

/** Whether every point a line draws is within `tol` px of another line, where that one has a value (linear between its
 *  points, as it is drawn); a line with a point where the other has none, or with no point drawn, is seen. */
function lies(pts: readonly Pt[], over: readonly Pt[], px: (y: number) => number, tol: number): boolean {
  const at = (t: number): number | null => {
    for (let j = 1; j < over.length; j++) {
      const a = over[j - 1], b = over[j]
      if (t < a.t || t > b.t) continue
      if (a.y === null || b.y === null || !Number.isFinite(a.y) || !Number.isFinite(b.y)) return null
      return b.t === a.t ? a.y : a.y + ((t - a.t) / (b.t - a.t)) * (b.y - a.y)
    }
    return null
  }
  const drawn = pts.filter((p): p is { t: number; y: number } => p.y !== null && Number.isFinite(p.y))
  return over.length >= 2 && drawn.length > 0 && drawn.every((p) => {
    const v = at(p.t)
    return v !== null && Math.abs(px(p.y) - px(v)) <= tol
  })
}

/** Which of the lines lie under a line drawn over them (as fitted): every point they draw within `tol` px of it. `px`
 *  puts a value on the card's y axis in px. */
export function hiddenUnder(lines: readonly Pt[][], over: readonly Pt[] | null, px: (y: number) => number, tol = SEEN_TOL): boolean[] {
  return lines.map((pts) => !!over && lies(pts, over, px, tol))
}

/** How many lines the curves are drawn as: one within `tol` px of an earlier one of its kind, both ways wherever they are
 *  drawn, is drawn as that one (two runs' identical curves, say). */
export function linesDrawn(lines: readonly { kind: string; pts: Pt[] }[], px: (y: number) => number, tol = SEEN_TOL): number {
  const one: { kind: string; pts: Pt[] }[] = []
  for (const l of lines) if (!one.some((o) => o.kind === l.kind && lies(l.pts, o.pts, px, tol) && lies(o.pts, l.pts, px, tol))) one.push(l)
  return one.length
}

/** The card's words on similar curves it cannot show apart: how many lie under as fitted, and how many of the rest are
 *  drawn as fewer lines; none when every one is seen. */
export function unseenWords(lines: readonly { kind: string; pts: Pt[] }[], fitted: readonly Pt[] | null, px: (y: number) => number): string[] {
  const under = hiddenUnder(lines.map((l) => l.pts), fitted, px)
  const seen = lines.filter((_, i) => !under[i])
  const hidden = lines.length - seen.length, drawn = linesDrawn(seen, px)
  return [
    hidden ? `${plural(hidden, 'similar curve lies', 'similar curves lie')} under as fitted` : '',
    drawn < seen.length ? `${plural(seen.length, 'similar curve')} ${seen.length === 1 ? 'is' : 'are'} drawn as ${plural(drawn, 'line')} (they coincide)` : '',
  ].filter(Boolean)
}

// ------------------------------------------------------------------ the network band
/** The band's nodes that stay bright: the cards' own, and this model's nodes whose entity is a match's entity — a match
 *  belongs to this model when it is a model curve of this run or a measured curve of this run's study. */
export function brightNodes(cardKeys: readonly string[], matches: readonly Match[], run: { runId: string; studyKey: string }, nodes: readonly { key: string; entityId: string | null; entityKind: string | null }[]): Set<string> {
  const out = new Set(cardKeys)
  const mine = matches.filter((m) => (m.kind === 'model' && m.run_id === run.runId) || (m.kind === 'measured' && m.study === run.studyKey))
  for (const n of nodes)
    if (n.entityId !== null && mine.some((m) => m.entity === n.entityId && (m.entityKind === null || m.entityKind === n.entityKind))) out.add(n.key)
  return out
}

// ------------------------------------------------------------------ whose curves are drawn
/** The sources of the matches, each once: a measured curve's study, a model curve's run; studies first, by key. Each
 *  with the files its values come from: index.json, the row files its curves are in and, where a match was answered
 *  from the precomputed index, topk.i32 (which curves) and topk.f32 (their distances). */
export function matchSources(matches: readonly Match[], data: SimilarityData): MatchSource[] {
  const rows = data.index.files.map((f) => f.path).filter((p) => /rows-\d+\.f32$/.test(p)).sort()
  const of = new Map<string, { scope: MatchSource['scope']; key: string; files: Set<string>; index: boolean }>()
  for (const m of matches) {
    const scope = m.kind === 'model' ? 'run' : 'study', key = m.kind === 'model' ? m.run_id : m.study
    if (key === null) continue
    const id = `${scope} ${key}`
    if (!of.has(id)) of.set(id, { scope, key, files: new Set(), index: false })
    const s = of.get(id)!
    s.files.add(rows[Math.floor(m.row / data.index.rows_per_file)])
    if (m.via === 'index') s.index = true
  }
  const by = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...of.values()]
    .sort((a, b) => by(b.scope, a.scope) || by(a.key, b.key))
    .map((s) => ({ scope: s.scope, key: s.key, files: ['similarity/index.json', ...[...s.files].sort(), ...(s.index ? ['similarity/topk.i32', 'similarity/topk.f32'] : [])] }))
}

// ------------------------------------------------------------------ what the curves panel draws
/** A card's similar curves as it draws them: each match's line on the card's scale, its hover's two lines and its link
 *  (that model's Explorer at that entity, or the study of a measured match); the card's lines about them; the kinds it
 *  draws, for its legend. */
export interface CardSimilar {
  lines: { id: string; kind: string; via: Match['via']; pts: Pt[]; words: [string, string]; href: string | null }[]
  notes: string[]
  kinds: ('model' | 'measured')[]
}

/** Every card's similar curves, by card key; `why` where none can be drawn at all (the Δ view, no index, a failure). */
export interface SimFound {
  cards: Map<string, CardSimilar>
  why: string | null
}
