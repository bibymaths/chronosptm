// COMPUTED BY THE ATLAS (a fourth kind of value, never mixed with measured, derived or model values).
// Residuals of a model run against a study's measured values: measured minus model, at the measured times only, where
// the run's trajectory has a value at exactly that time (never interpolated: neither the measured values nor the
// model's). Nothing is imputed: a null or a value that is not finite (NaN, ±infinity) on either side leaves that point
// out, and every point left out is counted with its reason (the gather's atlas/build/residuals.py follows the same
// rules, in the same words).
import type { Measurement, Trajectory } from '../data/types'

/** The study entity kind a PhosKinTime layer is joined to (FORMAT.md: trajectories join on entity_id). */
export const LAYER_KIND: Record<string, string> = { phospho: 'ptm_site', protein: 'protein', rna: 'transcript', mrna: 'transcript' }

const normUnit = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ')
const MINUTES = new Set(['minutes', 'minute', 'min', 'm'])
export const isMinutes = (u: string | null | undefined) => MINUTES.has(normUnit(u))

export interface Scale {
  ok: boolean
  /** how a model value is put on the measured scale, in one sentence */
  how: string
  /** the assumption this makes, in one sentence */
  assumption: string | null
  reason: string | null
  convert: (pred: number) => number | null
}

/**
 * The scale on which a model value (its unit) is compared with a measured value (its value type). Only two cases are
 * known: the same quantity, or a log2 fold change against a fold change (compared on the log2 scale). Anything else
 * is not compared.
 */
export function comparisonScale(valueType: string | null, unit: string | null): Scale {
  const v = normUnit(valueType)
  const u = normUnit(unit)
  if (v && v === u) return { ok: true, how: `both are ${valueType}; compared as stored.`, assumption: null, reason: null, convert: (p) => p }
  if ((v === 'log2 fc' || v === 'log2 fold change') && (u === 'fold change' || u === 'fc')) {
    return {
      ok: true,
      how: 'the model’s fold change is put on the measured log2 scale as log2(value_pred); a value_pred ≤ 0 has no log2 and is left out.',
      assumption: 'the model’s fold change and the study’s log2 fold change are relative to the same baseline (the study’s baseline time); the tools do not state this.',
      reason: null,
      convert: (p) => (p > 0 ? Math.log2(p) : null),
    }
  }
  return { ok: false, how: '', assumption: null, reason: `the measured value type (${valueType ?? 'not stated'}) and the model unit (${unit ?? 'not stated'}) are not a pair the atlas knows how to compare`, convert: () => null }
}

export interface ResidualPoint {
  run_id: string
  study_key: string
  entity_id: string
  entity_kind: string
  layer: string
  condition: string | null
  replicate: string | null
  time_min: number
  measured: number
  model_pred: number
  model_on_measured_scale: number
  residual: number
}

export interface LeftOut {
  reason: string
  count: number
}

export interface ResidualSet {
  run_id: string
  points: ResidualPoint[]
  leftOut: LeftOut[]
  scales: string[]
  assumptions: string[]
}

/**
 * The fitted trajectory rows of a run: scenario "fit" (or none) and one sample, "best" when the run has it, else the
 * first sample id in sort order (a run with posterior samples stores several).
 */
export function fittedTrajectories(traj: Trajectory[]): Trajectory[] {
  const fit = traj.filter((t) => !t.scenario || t.scenario === 'fit')
  const ids = [...new Set(fit.map((t) => t.sample_id ?? null))]
  const pick = ids.includes('best') ? 'best' : ids.filter((x): x is string => x !== null).sort()[0] ?? null
  return fit.filter((t) => (t.sample_id ?? null) === pick || (pick !== null && (t.sample_id ?? null) === null && !ids.some((x) => x !== null && x !== pick)))
}

const tkey = (t: number) => (Math.round(t * 1e9) / 1e9).toString()
const ckey = (c: string | null | undefined) => c ?? ''

/**
 * measured − model for one run. `measured` are the export's rows (any studies; only the run's study is used),
 * `traj` the run's rows of runs/trajectories.parquet. Only scenario "fit" (or no scenario), the run's best sample
 * (fittedTrajectories) and role "observed" series are compared: those are the series the run was fitted to.
 */
export interface Baselines {
  /** per layer, the time the run states its fold change is relative to (runs.json layers[].fold_change_baseline.time) */
  run: Record<string, number | null>
  /** the study's baseline time (export studies.parquet baseline_time) */
  study: number | null
}

/** The baselines a run and its study state (runs.json layers and studies.parquet), for the log2-scale comparison. */
export function baselinesOf(run: { layers?: unknown }, studyBaseline: number | null): Baselines {
  const out: Record<string, number | null> = {}
  if (Array.isArray(run.layers))
    for (const l of run.layers as { id?: string; fold_change_baseline?: { time?: number | null } }[]) if (l?.id) out[l.id] = l.fold_change_baseline?.time ?? null
  return { run: out, study: studyBaseline }
}

export function residuals(runId: string, studyKey: string, measured: Measurement[], traj: Trajectory[], baselines: Baselines | null = null): ResidualSet {
  const left = new Map<string, number>()
  const out = (r: string, n = 1) => left.set(r, (left.get(r) ?? 0) + n)
  // model values by entity, kind, condition and time
  const model = new Map<string, { vals: Set<number>; unit: string | null; layer: string; nulls: number; notFinite: number }>()
  for (const t of fittedTrajectories(traj.filter((x) => x.run_id === runId))) {
    if (t.role && t.role !== 'observed') continue
    if (!t.entity_id || !t.layer) continue
    const kind = LAYER_KIND[t.layer]
    if (!kind) continue
    const k = `${t.entity_id}\u0000${kind}\u0000${ckey(t.condition)}\u0000${tkey(t.time_min)}`
    let m = model.get(k)
    if (!m) model.set(k, (m = { vals: new Set(), unit: t.unit, layer: t.layer, nulls: 0, notFinite: 0 }))
    if (t.value_pred === null || t.value_pred === undefined) m.nulls++
    else if (!Number.isFinite(t.value_pred)) m.notFinite++
    else m.vals.add(t.value_pred)
  }
  const points: ResidualPoint[] = []
  const scales = new Set<string>()
  const assumptions = new Set<string>()
  // baselines the run and the study both state (equal ones only): one sentence per pair, listing its layers
  const stated = new Map<string, Set<string>>()
  for (const r of measured) {
    if (r.study_key !== studyKey) continue
    if (r.value === null || r.value === undefined) {
      out('the measured value is null (missing)')
      continue
    }
    if (!Number.isFinite(r.value)) {
      out('the measured value is not finite')
      continue
    }
    if (!isMinutes(r.time_unit)) {
      out(`the measured time unit is ${r.time_unit ?? 'not stated'}, not minutes`)
      continue
    }
    const m = model.get(`${r.entity_id}\u0000${r.entity_kind}\u0000${ckey(r.condition)}\u0000${tkey(r.time)}`)
    if (!m) {
      out('the run has no fitted value at this entity, condition and measured time')
      continue
    }
    if (m.vals.size === 0 && m.notFinite === 0) {
      out('the run’s value at this time is null')
      continue
    }
    if (m.notFinite > 0) {
      out('the run’s value at this time is not finite')
      continue
    }
    if (m.vals.size > 1) {
      out('the run stores more than one value at this time (not compared)')
      continue
    }
    const pred = [...m.vals][0]
    const sc = comparisonScale(r.value_type, m.unit)
    if (!sc.ok) {
      out(sc.reason!)
      continue
    }
    if (sc.assumption && baselines) {
      // the conversion assumes one baseline: where the run and the study both state theirs, they must be equal
      const rb = baselines.run[m.layer]
      if (rb !== undefined && rb !== null && baselines.study !== null && rb !== baselines.study) {
        out(`the run’s fold change is relative to time ${rb}, the study’s log2 fold change to time ${baselines.study}`)
        continue
      }
      if (rb !== undefined && rb !== null && baselines.study !== null) {
        const k = `${rb}\u0000${baselines.study}`
        if (!stated.has(k)) stated.set(k, new Set())
        stated.get(k)!.add(m.layer)
        scales.add(sc.how)
        const on0 = sc.convert(pred)
        if (on0 === null) {
          out('the model value is ≤ 0, so it has no log2')
          continue
        }
        points.push({ run_id: runId, study_key: r.study_key, entity_id: r.entity_id, entity_kind: r.entity_kind, layer: m.layer, condition: r.condition, replicate: r.replicate, time_min: r.time, measured: r.value, model_pred: pred, model_on_measured_scale: on0, residual: r.value - on0 })
        continue
      }
    }
    const on = sc.convert(pred)
    if (on === null) {
      out('the model value is ≤ 0, so it has no log2')
      continue
    }
    scales.add(sc.how)
    if (sc.assumption) assumptions.add(sc.assumption)
    points.push({ run_id: runId, study_key: r.study_key, entity_id: r.entity_id, entity_kind: r.entity_kind, layer: m.layer, condition: r.condition, replicate: r.replicate, time_min: r.time, measured: r.value, model_pred: pred, model_on_measured_scale: on, residual: r.value - on })
  }
  const listed = [...stated].map(([k, layers]) => {
    const [rb, sb] = k.split('\u0000')
    const ls = [...layers]
    const names = ls.length > 1 ? `${ls.slice(0, -1).join(', ')} and ${ls[ls.length - 1]}` : ls[0]
    return `the run states that its fold change (layer${ls.length > 1 ? 's' : ''} ${names}) is relative to time ${rb} (runs.json layers[].fold_change_baseline) and the study’s baseline time is ${sb}: the same baseline.`
  })
  return { run_id: runId, points, leftOut: [...left].map(([reason, count]) => ({ reason, count })), scales: [...scales], assumptions: [...listed, ...assumptions] }
}

/** The identity of a measured value (one replicate of one entity at one time). */
export const pointKey = (p: Pick<ResidualPoint, 'entity_id' | 'entity_kind' | 'condition' | 'replicate' | 'time_min'>) => `${p.entity_id}\u0000${p.entity_kind}\u0000${ckey(p.condition)}\u0000${p.replicate ?? ''}\u0000${tkey(p.time_min)}`

export interface Summary {
  n: number
  rss: number | null
  rmse: number | null
  bias: number | null
  maxAbs: number | null
}

export function summarize(rs: number[]): Summary {
  const n = rs.length
  if (!n) return { n: 0, rss: null, rmse: null, bias: null, maxAbs: null }
  let rss = 0
  let sum = 0
  let mx = 0
  for (const r of rs) {
    rss += r * r
    sum += r
    mx = Math.max(mx, Math.abs(r))
  }
  return { n, rss, rmse: Math.sqrt(rss / n), bias: sum / n, maxAbs: mx }
}
