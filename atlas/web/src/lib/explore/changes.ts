// Where the dynamics change (spec "Change points"): every curve of a card gets its change points, found by atlas-core's
// port of PhosKinTime's cpdust (wasm/changepoints.ts detectBatch: Gaussian mean changes, MBIC, DUST pruning, a noise
// floor of 0.1 of the range, ramps merged). A change point belongs to the curve, not to the view: it is found on the
// curve's own values, never on the page's scale (fold change, log2) or on Δ, so switching the scale never moves one.
// - as fitted and your change: the engine's simulated amounts on its grid (the quantity engine/changepoints.json was
//   precomputed from: the stored trajectories' value_pred);
// - measured: the stored measured values at the measured times, each replicate on its own;
// - where the model does not run here, the model's marks are the snapshot's precomputed ones (engine/changepoints.json,
//   E4, found on the stored trajectories).
// Nothing is imputed: a missing or non-finite value splits a series, each run of 3 or more finite values is searched on
// its own (its indices mapped back), a shorter run has none, and no change spans a gap.
import type { Atlas } from '../data/atlas'
import type { SimResult } from '../engine/types'
import { fmtNum } from '../plots/segments'
import { detectBatch, type Change } from '../wasm/changepoints'
import type { CardCurves, MeasuredSeries } from './cards'

export type CurveName = 'fitted' | 'changed' | 'measured'
export const CURVES: readonly CurveName[] = ['fitted', 'changed', 'measured']
/** each curve in the words the legend and the hover name it by */
export const CURVE_WORDS: Record<CurveName, string> = { fitted: 'as fitted', changed: 'your change', measured: 'measured' }

/**
 * A change point of a curve: the detector's Change, its indices into the curve's own times (a result's times for as
 * fitted and your change, which the band's ticks read; the replicate's times for measured), and those times: `t` the
 * time of `at` (the first time after the change, where it is drawn), `after` the last time before it and `until` the
 * last time it spans. `replicate`, `condition`: the measured replicate it is of, in its condition.
 */
export interface Mark extends Change {
  t: number
  after: number
  until: number
  replicate: string | null
  condition: string | null
}

/** engine/changepoints.json (FORMAT.md): each change [at_time, from_time, to_time] of a stored trajectory. */
export interface StoredChangepoints {
  format: string
  time_unit: string | null
  series: { sbml_id: string; scenario: string; changes: [number, number, number][]; gaps?: number; skipped?: string }[]
}

/** The map's key: a node's key and the curve. */
export const cpKey = (node: string, curve: CurveName) => `${node}:${curve}`
/** The legend's words (constraints: exact). */
export const legendWords = (curve: CurveName) => `${CURVE_WORDS[curve]} — change point (computed by the atlas, cpdust)`
const at = (v: number) => fmtNum(+v.toPrecision(4))
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
/** The row of each of measured's spans under a card's time axis `axis` px wide (from t0 to t1), the spans in order of
 *  their start: the first row whose last span ends more than 8 px before it starts, else a new row. */
export function spanRowsOn(spans: readonly { after: number; until: number }[], t0: number, t1: number, axis: number): number[] {
  const at = (v: number) => ((v - t0) / (t1 - t0 || 1)) * axis
  const rows: number[] = []
  return spans.map((m) => {
    let row = rows.findIndex((end) => end + 8 < at(m.after))
    if (row < 0) row = rows.push(at(m.until)) - 1
    else rows[row] = at(m.until)
    return row
  })
}

/** The hover's words: "measured: changes between t = 30 and 60", the replicates it is of after them, each condition
 *  with its own ("condition A, replicates r1 and r2; condition B, replicate r1"): never mixed. */
export function hoverWords(curve: CurveName, m: { after: number; until: number }, of: { replicate: string | null; condition?: string | null }[] = []): string {
  const by = new Map<string, Set<string>>()
  for (const s of of) {
    const c = s.condition ?? ''
    if (!by.has(c)) by.set(c, new Set())
    if (s.replicate !== null && s.replicate !== '') by.get(c)!.add(s.replicate)
  }
  const parts = [...by.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([c, reps]) => [c ? `condition ${c}` : '', reps.size ? `replicate${reps.size === 1 ? '' : 's'} ${list([...reps])}` : ''].filter(Boolean).join(', '))
    .filter(Boolean)
  return `${CURVE_WORDS[curve]}: changes between t = ${at(m.after)} and ${at(m.until)}${parts.length ? ` (${parts.join('; ')})` : ''}`
}

/** The runs of finite values of a series: [first index, length] each, in order. */
export function finiteRuns(values: ArrayLike<number | null>): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  for (let i = 0; i <= values.length; i++) {
    const v = i < values.length ? values[i] : null
    const ok = typeof v === 'number' && Number.isFinite(v)
    if (ok && start < 0) start = i
    else if (!ok && start >= 0) {
      out.push([start, i - start])
      start = -1
    }
  }
  return out
}

/** The detector's least series: a run of fewer values has no change point. */
export const MIN_RUN = 3

type Detect = (series: Float64Array[]) => Promise<Change[][]>

/** One series to search, and where its marks go. */
interface Job {
  key: string
  times: ArrayLike<number>
  values: ArrayLike<number | null>
  replicate: string | null
  condition: string | null
}

/** Every job's runs searched in one batch; each change mapped back from its run to the series' own indices and times. */
async function search(jobs: Job[], detect: Detect, out: Map<string, Mark[]>) {
  const runs: { job: Job; start: number; y: Float64Array }[] = []
  for (const job of jobs) {
    for (const [start, n] of finiteRuns(job.values)) {
      if (n < MIN_RUN) continue
      const y = new Float64Array(n)
      for (let i = 0; i < n; i++) y[i] = job.values[start + i] as number
      runs.push({ job, start, y })
    }
  }
  const found = runs.length ? await detect(runs.map((r) => r.y)) : []
  runs.forEach(({ job, start }, i) => {
    for (const c of found[i] ?? []) {
      const ix = { at: start + c.at, from: start + c.from, to: start + c.to }
      // a change point is never a run's first index, so the time before it is in the same run
      const before = Math.max(start, ix.from - 1)
      push(out, job.key, { ...ix, t: job.times[ix.at], after: job.times[before], until: job.times[ix.to], replicate: job.replicate, condition: job.condition })
    }
  })
}

function push(out: Map<string, Mark[]>, key: string, m: Mark) {
  const list = out.get(key)
  if (list) list.push(m)
  else out.set(key, [m])
}

/** The snapshot's change points of the stored fit as marks on the stored result's times (storedResult): each time
 *  found among them, the time before the change the series' last finite one before it. */
function fromSnapshot(nodes: { key: string; sbml: string | null }[], file: StoredChangepoints, fitted: SimResult, out: Map<string, Mark[]>) {
  const bySbml = new Map(file.series.filter((s) => s.scenario === 'fit').map((s) => [s.sbml_id, s]))
  const index = new Map(Array.from(fitted.times, (t, i) => [t, i]))
  for (const { key, sbml } of nodes) {
    const s = sbml === null ? undefined : bySbml.get(sbml)
    const v = sbml === null ? undefined : fitted.series.get(sbml)
    if (!s || !v) continue
    for (const [atT, fromT, toT] of s.changes) {
      const a = index.get(atT), f = index.get(fromT), e = index.get(toT)
      if (a === undefined || f === undefined || e === undefined) continue
      let b = f - 1
      while (b >= 0 && !Number.isFinite(v[b])) b--
      push(out, cpKey(key, 'fitted'), { at: a, from: f, to: e, t: atT, after: b >= 0 ? fitted.times[b] : fromT, until: toT, replicate: null, condition: null })
    }
  }
}

export interface ChangeInput {
  /** as fitted: the engine's simulation, or where the model does not run here the stored fit (storedResult) */
  fitted: SimResult | null
  /** your change, where it is simulated */
  changed: SimResult | null
  /** engine/changepoints.json, for the model's marks where the model does not run here; null: the snapshot has none */
  stored?: StoredChangepoints | null
  /** more nodes whose model curves get change points (the network band's), besides the cards' */
  nodes?: readonly { key: string; sbml_id: string | null }[]
  /** the detector (detectBatch with its defaults; a test passes its own) */
  detect?: Detect
}

/**
 * The change points of every curve of the cards (and of the band's nodes' model curves), keyed `<node key>:<curve>`
 * with curve fitted | changed | measured. `unavailable`: the model does not run here, so the model's marks are the
 * snapshot's (`stored`), and there is no your change.
 */
export async function changePoints(cards: CardCurves[], unavailable: boolean, input: ChangeInput): Promise<Map<string, Mark[]>> {
  const detect = input.detect ?? ((s: Float64Array[]) => detectBatch(s))
  const out = new Map<string, Mark[]>()
  const nodes = new Map<string, string | null>(cards.map((c) => [c.key, c.sbml]))
  for (const n of input.nodes ?? []) if (!nodes.has(n.key)) nodes.set(n.key, n.sbml_id)
  const list = [...nodes].map(([key, sbml]) => ({ key, sbml }))
  const jobs: Job[] = []
  // the model's curves, on its own values (the engine's amounts)
  const model = (r: SimResult | null, curve: 'fitted' | 'changed') => {
    if (!r) return
    for (const { key, sbml } of list) {
      const v = sbml === null ? undefined : r.series.get(sbml)
      if (v) jobs.push({ key: cpKey(key, curve), times: r.times, values: v, replicate: null, condition: null })
    }
  }
  if (unavailable) {
    if (input.stored && input.fitted) fromSnapshot(list, input.stored, input.fitted, out)
  } else {
    model(input.fitted, 'fitted')
    model(input.changed, 'changed')
  }
  // the measured values as stored, each replicate of each condition on its own; a series whose times do not strictly
  // increase is not one
  for (const c of cards) for (const m of c.measuredSeries) if (increasing(m)) jobs.push({ key: cpKey(c.key, 'measured'), times: m.times, values: m.values, replicate: m.replicate, condition: m.condition })
  await search(jobs, detect, out)
  for (const marks of out.values()) marks.sort((a, b) => a.t - b.t)
  return out
}

const increasing = (m: MeasuredSeries) => m.times.every((t, i) => i === 0 || t > m.times[i - 1])

/** A card's words for the measured series that are not searched, or not all of them. */
export function skippedWords(series: readonly MeasuredSeries[]): string[] {
  return [
    ...(series.some((r) => increasing(r) && finiteRuns(r.values).some(([, n]) => n < MIN_RUN)) ? [`measured runs of fewer than ${MIN_RUN} values have no change point`] : []),
    ...(series.some((r) => !increasing(r)) ? ['a measured series whose times do not strictly increase has no change point'] : []),
  ]
}

/** The curves the legend of the marks names: each curve the cards draw, and measured where a card has a measured series
 *  searched (its spans are of the values as stored, so they are drawn also where the page's scale drops every one). */
export const legendCurves = (cards: readonly CardCurves[]): CurveName[] => CURVES.filter((c) => cards.some((k) => (c === 'measured' ? k.measuredSeries.length > 0 : k[c] !== null)))

/** The snapshot's change points of an engine (engine/changepoints.json): the file, null where the snapshot has none; or
 *  why it could not be read. One read at a time per file; a failed one is tried again when next asked. */
export function storedChangepoints(atlas: Atlas, engine: string): Promise<{ file: StoredChangepoints | null; why: string | null }> {
  const path = `${engine}/changepoints.json`
  if (!atlas.snap.has(path)) return Promise.resolve({ file: null, why: null })
  let reads = inFlight.get(atlas)
  if (!reads) inFlight.set(atlas, (reads = new Map()))
  let p = reads.get(path)
  if (!p) {
    p = atlas.snap.json<StoredChangepoints>(path).then(
      (file) => ({ file, why: null }),
      (e) => {
        reads.delete(path)
        return { file: null, why: `The stored change points (engine/changepoints.json) could not be read (${(e as Error).message}), so only the measured values have them.` }
      },
    )
    reads.set(path, p)
  }
  return p
}
const inFlight = new WeakMap<Atlas, Map<string, Promise<{ file: StoredChangepoints | null; why: string | null }>>>()

/** Whether the cards draw a change point: a mark within the run of a curve a card draws (as fitted, your change, or
 *  measured where the card searches its series), as CurveCard.svelte draws them; the band's marks of nodes that are no
 *  card's are not on the cards. */
export function cardsDrawMarks(cards: readonly CardCurves[], marks: ReadonlyMap<string, readonly Mark[]>, t0: number, t1: number): boolean {
  const drawn = (c: CardCurves, curve: CurveName) => (curve === 'measured' ? c.measuredSeries.length > 0 : c[curve] !== null)
  return cards.some((c) => CURVES.some((curve) => drawn(c, curve) && (marks.get(cpKey(c.key, curve)) ?? []).some((m) => m.t >= t0 && m.t <= t1)))
}

/** The scrubber's marks: each time a card's curve changes (one per time and curve), within the run. */
export function scrubberMarks(cards: CardCurves[], marks: ReadonlyMap<string, readonly Mark[]>, t0: number, t1: number): { t: number; curve: CurveName }[] {
  const seen = new Set<string>()
  const out: { t: number; curve: CurveName }[] = []
  for (const c of cards)
    for (const curve of CURVES)
      for (const m of marks.get(cpKey(c.key, curve)) ?? []) {
        const k = `${curve}:${m.t}`
        if (m.t < t0 || m.t > t1 || seen.has(k)) continue
        seen.add(k)
        out.push({ t: m.t, curve })
      }
  return out.sort((a, b) => a.t - b.t || CURVES.indexOf(a.curve) - CURVES.indexOf(b.curve))
}
