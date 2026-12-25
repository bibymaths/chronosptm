// COMPUTED BY THE ATLAS (a fourth kind of value, never mixed with measured, derived or model values).
// Residuals of a model run against a study's measured values: measured minus model, at the measured times only, where
// the run's trajectory has a value at exactly that time (never interpolated: neither the measured values nor the
// model's). Nothing is imputed: a null on either side leaves that point out, and every point left out is counted with
// its reason.
import type { Measurement, Trajectory } from '../data/types'

export const ATLAS_KIND = 'computed by the atlas'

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
  const model = new Map<string, { vals: Set<number>; unit: string | null; layer: string; nulls: number }>()
  for (const t of fittedTrajectories(traj.filter((x) => x.run_id === runId))) {
    if (t.role && t.role !== 'observed') continue
    if (!t.entity_id || !t.layer) continue
    const kind = LAYER_KIND[t.layer]
    if (!kind) continue
    const k = `${t.entity_id}\u0000${kind}\u0000${ckey(t.condition)}\u0000${tkey(t.time_min)}`
    let m = model.get(k)
    if (!m) model.set(k, (m = { vals: new Set(), unit: t.unit, layer: t.layer, nulls: 0 }))
    if (t.value_pred === null || t.value_pred === undefined || Number.isNaN(t.value_pred)) m.nulls++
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
    if (!isMinutes(r.time_unit)) {
      out(`the measured time unit is ${r.time_unit ?? 'not stated'}, not minutes`)
      continue
    }
    const m = model.get(`${r.entity_id}\u0000${r.entity_kind}\u0000${ckey(r.condition)}\u0000${tkey(r.time)}`)
    if (!m) {
      out('the run has no fitted value at this entity, condition and measured time')
      continue
    }
    if (m.vals.size === 0) {
      out('the run’s value at this time is null')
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

/** Keep, in every set, only the measured values that every set compares (so that runs are compared on the same data). */
export function sharedPoints(sets: ResidualSet[]): { sets: ResidualSet[]; shared: number; dropped: number[] } {
  if (!sets.length) return { sets, shared: 0, dropped: [] }
  const common = new Set(sets[0].points.map(pointKey))
  for (const s of sets.slice(1)) {
    const here = new Set(s.points.map(pointKey))
    for (const k of [...common]) if (!here.has(k)) common.delete(k)
  }
  const dropped = sets.map((s) => s.points.filter((p) => !common.has(pointKey(p))).length)
  return { sets: sets.map((s) => ({ ...s, points: s.points.filter((p) => common.has(pointKey(p))) })), shared: common.size, dropped }
}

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

export interface FitSummary extends Summary {
  run_id: string
  k: number | null
  aic: number | null
  bic: number | null
  dAic: number | null
  dBic: number | null
  note: string | null
}

/**
 * n, RSS, RMSE and, under a Gaussian iid-residual assumption, AIC = n·ln(RSS/n) + 2k and BIC = n·ln(RSS/n) + k·ln(n);
 * ΔAIC and ΔBIC are relative to the lowest value among the runs given. k is the number of fitted parameters
 * (fittedParameterCount); a run without k, or with RSS = 0, gets no AIC/BIC.
 */
export function fitSummaries(sets: ResidualSet[], ks: Record<string, number | null>): FitSummary[] {
  const rows: FitSummary[] = sets.map((s) => {
    const sm = summarize(s.points.map((p) => p.residual))
    const k = ks[s.run_id] ?? null
    let aic: number | null = null
    let bic: number | null = null
    let note: string | null = null
    if (sm.n === 0) note = 'no measured value to compare'
    else if (k === null) note = 'the number of fitted parameters is not known (no parameters table)'
    else if (!(sm.rss! > 0)) note = 'RSS is 0, so ln(RSS/n) is undefined'
    else {
      const l = sm.n * Math.log(sm.rss! / sm.n)
      aic = l + 2 * k
      bic = l + k * Math.log(sm.n)
    }
    return { run_id: s.run_id, ...sm, k, aic, bic, dAic: null, dBic: null, note }
  })
  const best = (f: (r: FitSummary) => number | null) => {
    const v = rows.map(f).filter((x): x is number => x !== null)
    return v.length ? Math.min(...v) : null
  }
  const ba = best((r) => r.aic)
  const bb = best((r) => r.bic)
  for (const r of rows) {
    r.dAic = r.aic !== null && ba !== null ? r.aic - ba : null
    r.dBic = r.bic !== null && bb !== null ? r.bic - bb : null
  }
  return rows
}

export interface EntityFit extends Summary {
  run_id: string
  entity_id: string
  entity_kind: string
  layer: string
  condition: string | null
}

/** Per entity (and condition): n, RMSE, bias, max |r|; sorted worst (largest RMSE) first. */
export function entityFits(points: ResidualPoint[]): EntityFit[] {
  const g = new Map<string, ResidualPoint[]>()
  for (const p of points) {
    const k = `${p.run_id}\u0000${p.entity_id}\u0000${p.entity_kind}\u0000${ckey(p.condition)}`
    let a = g.get(k)
    if (!a) g.set(k, (a = []))
    a.push(p)
  }
  const out: EntityFit[] = []
  for (const ps of g.values()) out.push({ run_id: ps[0].run_id, entity_id: ps[0].entity_id, entity_kind: ps[0].entity_kind, layer: ps[0].layer, condition: ps[0].condition, ...summarize(ps.map((p) => p.residual)) })
  out.sort((a, b) => (b.rmse ?? -1) - (a.rmse ?? -1) || a.entity_id.localeCompare(b.entity_id))
  return out
}

/** Per layer: n, RMSE, bias, max |r|. */
export function layerFits(points: ResidualPoint[]): (Summary & { run_id: string; layer: string })[] {
  const g = new Map<string, ResidualPoint[]>()
  for (const p of points) {
    const k = `${p.run_id}\u0000${p.layer}`
    let a = g.get(k)
    if (!a) g.set(k, (a = []))
    a.push(p)
  }
  return [...g.values()].map((ps) => ({ run_id: ps[0].run_id, layer: ps[0].layer, ...summarize(ps.map((p) => p.residual)) })).sort((a, b) => a.run_id.localeCompare(b.run_id) || a.layer.localeCompare(b.layer))
}

export interface SignPattern {
  run_id: string
  entity_id: string
  entity_kind: string
  condition: string | null
  /** one per measured time, in time order: the sign of the mean residual over the replicates at that time */
  times: number[]
  signs: (-1 | 0 | 1)[]
  pattern: string
  runs: number
  longest: number
}

/**
 * The sign of the residual over time: at each measured time, the sign of the mean residual over its replicates
 * (+ model below the data, − model above it, 0 exactly equal). A run is a maximal stretch of consecutive times with
 * the same non-zero sign; a long run means the model misses the data on one side for that long.
 */
export function signPatterns(points: ResidualPoint[]): SignPattern[] {
  const g = new Map<string, ResidualPoint[]>()
  for (const p of points) {
    const k = `${p.run_id}\u0000${p.entity_id}\u0000${p.entity_kind}\u0000${ckey(p.condition)}`
    let a = g.get(k)
    if (!a) g.set(k, (a = []))
    a.push(p)
  }
  const out: SignPattern[] = []
  for (const ps of g.values()) {
    const byT = new Map<string, { t: number; rs: number[] }>()
    for (const p of ps) {
      const k = tkey(p.time_min)
      let e = byT.get(k)
      if (!e) byT.set(k, (e = { t: p.time_min, rs: [] }))
      e.rs.push(p.residual)
    }
    const ts = [...byT.values()].sort((a, b) => a.t - b.t)
    const signs = ts.map((e) => {
      const m = e.rs.reduce((a, b) => a + b, 0) / e.rs.length
      return (m > 0 ? 1 : m < 0 ? -1 : 0) as -1 | 0 | 1
    })
    let runs = 0
    let longest = 0
    let cur = 0
    let prev: number = 0
    for (const s of signs) {
      if (s !== 0 && s === prev) cur++
      else {
        if (s !== 0) runs++
        cur = s !== 0 ? 1 : 0
      }
      prev = s
      longest = Math.max(longest, cur)
    }
    out.push({ run_id: ps[0].run_id, entity_id: ps[0].entity_id, entity_kind: ps[0].entity_kind, condition: ps[0].condition, times: ts.map((e) => e.t), signs, pattern: signs.map((s) => (s > 0 ? '+' : s < 0 ? '−' : '0')).join(' '), runs, longest })
  }
  return out.sort((a, b) => b.longest - a.longest || a.entity_id.localeCompare(b.entity_id))
}

export const RESIDUAL_METHOD = 'Residual = measured − model at each measured time where the run’s fitted trajectory (scenario “fit”, sample “best”, role “observed”) has a value at exactly that time; neither side is interpolated, a null on either side is left out and counted.'
export const AIC_METHOD = 'For each run on the same measured values: n, RSS = Σ residual², RMSE = √(RSS/n); assuming the residuals are independent and Gaussian with one common variance, AIC = n·ln(RSS/n) + 2k and BIC = n·ln(RSS/n) + k·ln(n), with k the number of fitted parameters in the run’s parameters table.'
export const NOT_RANKED = 'a comparison under the stated assumption, computed by the atlas; the tools did not rank these runs'
