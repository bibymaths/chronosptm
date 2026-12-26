// The distance to the measured data on the Model page, COMPUTED BY THE ATLAS: the residual sum of squares
// Σ (measured − model)² at the measured times, per entity and in total, by the compute/residuals.ts rules (the gather's
// atlas/build/residuals.py and runs/distances.json follow the same): only the run's study, minutes, a model value at
// exactly the measured time (nothing interpolated or imputed), a null or a value that is not finite left out and
// counted with its reason, a model fold change put on a measured log2 scale. Summed by atlas-core's rss_batch
// (wasm/rss.ts): every entity in one call, the total (every pair of the run as one series, as distances.json sums it)
// in a second.
//
// The model's values are rows in the shape of runs/trajectories.parquet: the run's stored fit itself (where the model
// does not run here), or a simulation in its place (simulatedRows: each stored row of the fit with the simulation's
// value on that row's scale). So as fitted and your change are compared on the same measured points, and the
// simulated as fitted gives the stored run's distance (runs/distances.json) within what parity.json lets the
// simulation differ from the stored fit.
//
// One rule more, for a simulation, as the cards draw it: an amount at or below the solver's absolute tolerance is the
// solver's noise, so where it would be compared on the log2 scale it is left out, with its reason.
import { fittedTrajectories, isMinutes, LAYER_KIND, residuals, type Baselines, type LeftOut } from '../compute/residuals'
import type { Measurement, Trajectory } from '../data/types'
import type { Parity, SimResult } from '../engine/types'
import { rssBatch } from '../wasm/rss'
export { fmtDistance } from '../data/words'
import { noBaseline, solverAtol } from './cards'

export interface Distance {
  /** Σ (measured − model)² over the points compared; null when none is (null is missing, never zero) */
  rss: number | null
  /** the points compared */
  n: number
  /** the measured values left out */
  left_out: number
  /** why, by reason, in compute/residuals.ts's words */
  reasons: LeftOut[]
}

export interface EntityDistance extends Distance {
  entity_id: string
  entity_kind: string
}

/** Per entity (the study's measured entities the run's fit holds, sorted by id and kind, as runs/distances.json lists
 *  them) and in total. */
export interface Distances {
  total: Distance
  entities: EntityDistance[]
}

export interface DistanceRun {
  runId: string
  studyKey: string
  /** the baselines the run and its study state (baselinesOf), for the log2 comparison; null: not checked */
  baselines: Baselines | null
}

/** A row of the model's values: a stored trajectory row, or one with a simulated value (simulatedRows). */
export interface ModelRow extends Trajectory {
  /** the solver's absolute tolerance, when the simulated amount behind value_pred is at or below it */
  low?: number
  /** why a simulation gives this row no value, in the cards' words */
  why?: string
}

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const seriesKey = (layer: string | null, protein: string | null, psite: string | null, role: string | null) => [layer, protein, psite, role].map((x) => x ?? '').join('\u0000')
/** residuals.ts's keys: an entity of a kind, a condition and a time (to 1e-9) */
const tkey = (t: number) => (Math.round(t * 1e9) / 1e9).toString()
const entityKey = (id: string, kind: string) => `${id}\u0000${kind}`
const pointKey = (id: string, kind: string, condition: string | null, t: number) => `${entityKey(id, kind)}\u0000${condition ?? ''}\u0000${tkey(t)}`

/**
 * A simulation in the place of the run's stored fit: each stored row of the fit (scenario fit, the best sample, no
 * condition, as parity.json compared them) with the simulation's value at its time, on the scale parity.json compared
 * that series on (a fold change: the simulation over its own value at the baseline time; as stored: as it is). A row
 * whose series, time or baseline the simulation does not have, or whose baseline amount is 0 or at or below the
 * solver's tolerance (no fold change over the solver's noise), gets no value (null).
 */
export function simulatedRows(sim: SimResult, stored: Trajectory[], parity: Parity, atol: number | null = solverAtol(parity, null)): ModelRow[] {
  const series = new Map(parity.series.map((s) => [seriesKey(s.layer, s.protein, s.psite, s.role), s]))
  const index = new Map(Array.from(sim.times, (t, i) => [tkey(t), i]))
  const at = (t: number) => index.get(tkey(t)) ?? -1
  const out: ModelRow[] = []
  for (const r of fittedTrajectories(stored)) {
    if (r.condition) continue
    const ps = series.get(seriesKey(r.layer, r.protein, r.psite, r.role))
    const v = ps ? sim.series.get(ps.sbml_id) : undefined
    const i = at(r.time_min)
    if (!ps || !v || i < 0) {
      const why = !ps ? 'parity.json compared no stored curve of this series, so it has no simulated value' : 'the simulation has no value of this series at this time'
      out.push({ ...r, value_pred: null, why })
      continue
    }
    const fold = /^fold change over t = (.+)$/.exec(ps.scale)
    let by = 1
    if (fold) {
      const j = at(Number(fold[1]))
      const b = j < 0 ? NaN : v[j]
      const none = noBaseline(b, Number(fold[1]), atol)
      if (none !== null) {
        out.push({ ...r, value_pred: null, why: `the simulation has no fold change: ${none}` })
        continue
      }
      by = b
    }
    const amount = v[i]
    const row: ModelRow = { ...r, value_pred: amount / by }
    if (atol !== null && finite(amount) && amount <= atol) row.low = atol
    out.push(row)
  }
  return out
}

/** residuals() of some measured rows, less the points whose simulated amount is the solver's noise on a log2 scale. */
function pair(measured: Measurement[], model: ModelRow[], run: DistanceRun, low: Map<string, number>, none: Map<string, string>) {
  // a measured value whose point the simulation gives no value is left out here, with the simulation's own reason
  const said = new Map<string, number>()
  const compared = measured.filter((m) => {
    const why = m.study_key === run.studyKey && finite(m.value) && isMinutes(m.time_unit) ? none.get(pointKey(m.entity_id, m.entity_kind, m.condition, m.time)) : undefined
    if (why === undefined) return true
    said.set(why, (said.get(why) ?? 0) + 1)
    return false
  })
  const r = residuals(run.runId, run.studyKey, compared, model, run.baselines)
  const left = new Map([...said, ...r.leftOut.map((l) => [l.reason, l.count] as const)])
  const points = r.points.filter((p) => {
    const atol = low.get(pointKey(p.entity_id, p.entity_kind, p.condition, p.time_min))
    // put on the log2 scale: log2(x) < x for every x > 0, so a converted value never equals the model's own
    if (atol === undefined || p.model_on_measured_scale === p.model_pred) return true
    const why = `the model's amount at this time is at or below the solver's tolerance (atol ${atol}), so it has no log2`
    left.set(why, (left.get(why) ?? 0) + 1)
    return false
  })
  return { points, reasons: [...left].map(([reason, count]) => ({ reason, count })) }
}

/** n points padded with NaN (rss_batch leaves NaN out) into series of one length, one after another. */
function padded(series: number[][]): { values: Float64Array; nPoints: number } {
  const nPoints = Math.max(0, ...series.map((s) => s.length))
  const values = new Float64Array(series.length * nPoints).fill(NaN)
  series.forEach((s, i) => values.set(s, i * nPoints))
  return { values, nPoints }
}

const sum = (l: LeftOut[]) => l.reduce((a, x) => a + x.count, 0)
const of = (rss: number, n: number, reasons: LeftOut[]): Distance => ({ rss: n === 0 || !Number.isFinite(rss) ? null : rss, n, left_out: sum(reasons), reasons })

/**
 * The distance of the model's values (`model`: the stored fit, or simulatedRows) to the study's measured values, per
 * entity and in total, computed by the atlas.
 */
export async function distance(measured: Measurement[], model: ModelRow[], run: DistanceRun): Promise<Distances> {
  const low = new Map<string, number>()
  const modelOf = new Map<string, ModelRow[]>()
  /** by point: why the simulation gives it no value */
  const none = new Map<string, string>()
  for (const r of model) {
    const kind = r.layer ? LAYER_KIND[r.layer] : undefined
    if (!r.entity_id || !kind) continue
    // observed series only, as residuals() compares: no other says anything about a point
    const observed = !r.role || r.role === 'observed'
    if (observed && r.why !== undefined) none.set(pointKey(r.entity_id, kind, r.condition, r.time_min), r.why)
    if (observed && r.low !== undefined) low.set(pointKey(r.entity_id, kind, r.condition, r.time_min), r.low)
    const k = entityKey(r.entity_id, kind)
    const rows = modelOf.get(k)
    if (rows) rows.push(r)
    else modelOf.set(k, [r])
  }
  // the entities listed: the study's measured ones that the run's fitted, observed rows hold
  const held = new Set(
    fittedTrajectories(model)
      .filter((t) => (!t.role || t.role === 'observed') && t.entity_id && t.layer && LAYER_KIND[t.layer])
      .map((t) => entityKey(t.entity_id!, LAYER_KIND[t.layer!])),
  )
  const measuredOf = new Map<string, Measurement[]>()
  for (const m of measured) {
    if (m.study_key !== run.studyKey) continue
    const k = entityKey(m.entity_id, m.entity_kind)
    const rows = measuredOf.get(k)
    if (rows) rows.push(m)
    else measuredOf.set(k, [m])
  }
  const keys = [...measuredOf.keys()].filter((k) => held.has(k)).sort()
  const per = keys.map((k) => pair(measuredOf.get(k)!, modelOf.get(k) ?? [], run, low, none))
  const all = pair(measured, model, run, low, none)

  const m = padded(per.map((p) => p.points.map((x) => x.measured)))
  const s = padded(per.map((p) => p.points.map((x) => x.model_on_measured_scale)))
  const entities = await rssBatch(m.values, s.values, per.length, m.nPoints)
  const total = await rssBatch(Float64Array.from(all.points, (x) => x.measured), Float64Array.from(all.points, (x) => x.model_on_measured_scale), 1, all.points.length)
  return {
    total: of(total.rss[0], total.n[0], all.reasons),
    entities: keys.map((k, i) => {
      const [entity_id, entity_kind] = k.split('\u0000')
      return { entity_id, entity_kind, ...of(entities.rss[i], entities.n[i], per[i].reasons) }
    }),
  }
}

/** The distance of one entity (a card's), or null where it is not listed. */
export const entityDistance = (d: Distances | null, entityId: string | null, entityKind: string | null): EntityDistance | null =>
  (d && entityId && entityKind ? d.entities.find((e) => e.entity_id === entityId && e.entity_kind === entityKind) : undefined) ?? null
