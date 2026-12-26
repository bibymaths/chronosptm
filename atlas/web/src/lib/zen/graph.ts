// Zen mode's network (H2): a model's graph (explore/graph.ts buildGraph) as a livegraph/1 document for the vendored
// viewer, which the atlas patched to draw each node in three layers on one scale (vendor/livegraph/CHANGES.md): a thin
// solid ring at the value as fitted, a fill at your change and a dashed ring at the measured value, each divided by
// the node's own as-fitted peak, the fill capped at FILL_CAP. The groups are the Explorer's five lanes; the links are
// the model's edges with their sign. Pure, and once per result (never per frame).
import type { SimResult } from '../engine/types'
import { LANES, type Graph, type Node, type NodeKind } from '../explore/graph'
import type { Graph as Doc, Measured, Shape } from '../../vendor/livegraph/livegraph'

/** the legend's line, word for word */
export const ZEN_LEGEND = 'ring: as fitted · fill: your change · dashed: measured'
/** the most a fill is drawn at, in units of the node's as-fitted peak (the ring at that peak) */
export const FILL_CAP = 1.5
/** a shape per lane, so a node's lane is said by more than its colour */
const SHAPE: Partial<Record<NodeKind, Shape>> = { kinase: 'hexagon', site: 'diamond', tf: 'square', mrna: 'circle', protein: 'pentagon' }

/** a node's measured values on Zen's scale: at each measured time the mean of its replicates and their SD (null where
 *  fewer than two), both computed by the atlas; label: in words, as the node's card names them */
export interface MeasuredMean extends Measured {
  sd: (number | null)[]
  /** the replicates at each time */
  n: number[]
  label: string
}
/** the measured values of the graph's nodes, by node key; a node not in it has none */
export type MeasuredByNode = Map<string, MeasuredMean>

export interface ZenOptions {
  /** the run's id: the network's title */
  title: string
  /** your change in words ("Inhibit K10001 · 100 %"), or that there is none */
  subtitle: string
  /** as fitted: the engine's simulation of the fitted model, or the run's stored trajectories */
  fittedFrom: 'simulated' | 'stored'
  timeUnit: string | null
  /** scaled.why (explore/cards.ts scaledCurves): the words in place of a species' number at index i (no fold change
   *  there, or at the solver's floor); null: its number is shown */
  why?: (sbml: string, which: 'fitted' | 'changed', i: number) => string | null
  /** a species' scale in words ("fold change over t = 0") */
  words?: (sbml: string) => string
  /** why your change is the model as fitted, when nothing can be changed (the model does not run here) */
  same?: string | null
}

const label = (n: Node) => {
  const name = n.label ?? n.id
  return n.kind === 'tf' ? `${name} activity` : n.kind === 'mrna' ? `${name} mRNA` : n.kind === 'protein' ? `${name} protein` : name
}
const values = (v: Float64Array) => Array.from(v, (x) => (Number.isFinite(x) ? x : null))
const sameTimes = (a: Float64Array, b: Float64Array) => a.length === b.length && a.every((t, i) => t === b[i])
/** each time of `to` as the samples of `from` it is at ([i, i]) or between ([i - 1, i]); null before the first or after
 *  the last */
function samplesAt(from: Float64Array, to: Float64Array): ([number, number] | null)[] {
  return Array.from(to, (t) => {
    let hi = 0
    while (hi < from.length && from[hi] < t) hi++
    if (hi < from.length && from[hi] === t) return [hi, hi]
    return hi === 0 || hi === from.length ? null : [hi - 1, hi]
  })
}
/** a series at other times: a straight line between two samples that both have a value, else no value */
function onTimes(v: Float64Array, from: Float64Array, to: Float64Array, at: ([number, number] | null)[]): (number | null)[] {
  return Array.from(to, (t, i) => {
    const s = at[i]
    if (!s) return null
    const [lo, hi] = s
    if (lo === hi) return Number.isFinite(v[hi]) ? v[hi] : null
    const a = v[lo], b = v[hi]
    return Number.isFinite(a) && Number.isFinite(b) ? a + ((b - a) * (t - from[lo])) / (from[hi] - from[lo]) : null
  })
}

/**
 * The livegraph/1 document of Zen mode. `fitted` and `changed` are on Zen's scale already (fold change, scaledCurves;
 * NaN where a value has none there): `series` is your change (as fitted when nothing is changed), `fitted` as fitted,
 * `data` the measured values. A node the model has no value for has no series at all; a missing value is null.
 */
export function zenGraph(g: Graph, fitted: SimResult, changed: SimResult | null, measured: MeasuredByNode, o: ZenOptions): Doc {
  const lanes = new Set(g.nodes.map((n) => n.kind))
  const series: Record<string, (number | null)[]> = {}
  const fit: Record<string, (number | null)[]> = {}
  const sbmlOf = new Map<string, string>()
  // your change on a time grid of its own: each time of the document as its samples there (its own index, never as
  // fitted's); null: the same grid
  const grid = changed && !sameTimes(changed.times, fitted.times) ? samplesAt(changed.times, fitted.times) : null
  for (const n of g.nodes) {
    const f = n.sbml_id === null ? undefined : fitted.series.get(n.sbml_id)
    if (!f) continue
    sbmlOf.set(n.key, n.sbml_id!)
    fit[n.key] = values(f)
    const c = changed?.series.get(n.sbml_id!)
    // your change: as fitted when nothing is changed; no value where its simulation has none of this species
    series[n.key] = !changed ? fit[n.key] : !c ? Array.from(f, () => null) : !grid ? values(c) : onTimes(c, changed.times, fitted.times, grid)
  }
  const data: Record<string, MeasuredMean> = {}
  for (const [key, m] of measured) if (m.t.length) data[key] = m
  const source = o.fittedFrom === 'simulated' ? fitted.label : "the run's stored trajectories"
  const why = o.why
  return {
    format: 'livegraph/1',
    meta: {
      title: o.title,
      subtitle: o.subtitle,
      note: `Each node against its own as-fitted peak; the fill is capped at ${FILL_CAP}× (its radius grows from a dot at 0 to about 1.3× the ring at the cap). As fitted: ${source}${changed ? `; your change: ${changed.label}` : ''}.`,
      value: { label: 'fold change', norm: 'fitted', cap: FILL_CAP, source: `as fitted: ${source}${changed ? ` · your change: ${changed.label}` : ''}`, same: changed ? null : (o.same ?? 'no change: the model as fitted') },
      legend: ZEN_LEGEND,
      time: o.timeUnit ? { unit: o.timeUnit } : undefined,
      links: { positive: '+ activates', negative: '− inhibits' },
      core: false,
    },
    groups: LANES.filter((l) => lanes.has(l.kind)).map((l) => ({ id: l.kind, label: l.title, shape: SHAPE[l.kind], order: LANES.indexOf(l) })),
    nodes: g.nodes.map((n) => ({ id: n.key, label: label(n), group: n.kind, info: n.sbml_id !== null && o.words && sbmlOf.has(n.key) ? o.words(n.sbml_id) : 'the model has no value for this node' })),
    // the model's edges (kinase on site, TF on gene) with their sign, and mRNA to its protein; a site's link to its own
    // protein is no edge of the model
    links: g.edges.filter((e) => e.kind !== 'site-of').map((e) => ({ source: e.from, target: e.to, sign: (e.sign > 0 ? 1 : e.sign < 0 ? -1 : 0) as 1 | -1 | 0, kind: e.kind })),
    time: Array.from(fitted.times),
    series,
    fitted: fit,
    data,
    words: why
      ? (id: string, layer: 'fitted' | 'series', i: number) => {
        const sbml = sbmlOf.get(id)
        if (sbml === undefined) return null
        if (layer === 'fitted' || !changed) return why(sbml, 'fitted', i)
        if (!grid) return why(sbml, 'changed', i)
        // at a sample of your change, its words; between two, the words both have (else its number), outside none
        const s = grid[i]
        if (!s) return null
        const a = why(sbml, 'changed', s[0])
        return s[0] === s[1] || a === why(sbml, 'changed', s[1]) ? a : null
      }
      : undefined,
  }
}

/** A condition in words: "condition A", or that none is stated. */
const conditionWords = (c: string | null) => (c === null || c === '' ? 'with no condition stated' : `condition ${c}`)
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/** The measured values of a node (cardCurves' `measured`, on Zen's scale) as the mean of the replicates at each time
 *  and their SD (null for fewer than two); `label`: the card's words for them. Nothing is imputed: a time has the
 *  values measured at it, and no other. Two conditions are never mixed (as on the cards): Zen draws one dashed ring a
 *  node, so it is of the first condition the card has, and the label names it and the others measured. */
export function replicateMeans(points: { t: number; y: number; replicate?: string | null; condition?: string | null }[], label: string): MeasuredMean {
  const conditions = [...new Set(points.map((p) => p.condition ?? null).map((c) => (c === '' ? null : c)))]
  const drawn = conditions[0] ?? null
  const at = new Map<number, number[]>()
  for (const p of points) {
    if ((p.condition === '' ? null : (p.condition ?? null)) !== drawn) continue
    if (!Number.isFinite(p.t) || !Number.isFinite(p.y)) continue
    const ys = at.get(p.t)
    if (ys) ys.push(p.y)
    else at.set(p.t, [p.y])
  }
  const t = [...at.keys()].sort((a, b) => a - b)
  const out: MeasuredMean = { t, y: [], sd: [], n: [], label }
  for (const time of t) {
    const ys = at.get(time)!
    const mean = ys.reduce((s, v) => s + v, 0) / ys.length
    out.y.push(mean)
    out.n.push(ys.length)
    out.sd.push(ys.length > 1 ? Math.sqrt(ys.reduce((s, v) => s + (v - mean) ** 2, 0) / (ys.length - 1)) : null)
  }
  const BY = ' (computed by the atlas)'
  const byAtlas = label.endsWith(BY)
  const base = byAtlas ? label.slice(0, -BY.length) : label
  // one condition (or none stated) is not named; of several, the one drawn, and the others measured
  const of = conditions.length > 1 ? `, ${conditionWords(drawn)} (Zen draws one condition a node: also measured, ${list(conditions.slice(1).map(conditionWords))})` : ''
  const their = conditions.length > 1 ? 'its' : 'the'
  if (out.n.some((k) => k > 1)) out.label = byAtlas ? `${base}${of}, and the mean ± SD of ${their} replicates at each time (both computed by the atlas)` : `${base}${of}, mean ± SD of ${their} replicates at each time${BY}`
  else out.label = `${base}${of}${byAtlas ? BY : ''}`
  return out
}
