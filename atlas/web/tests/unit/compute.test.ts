// Tests of every value the atlas computes itself ("computed by the atlas"), with expected numbers worked out by hand
// or by an independent implementation written here. Data: hand-made rows and the demo snapshot of INVENTED data.
import { describe, expect, it } from 'vitest'
import { residuals, sharedPoints, fitSummaries, entityFits, layerFits, signPatterns, comparisonScale } from '../../src/lib/compute/residuals'
import { fittedParameterCount } from '../../src/lib/compute/params'
import { checkAdditivity, removeRegulator, ADDITIVITY_BOUND } from '../../src/lib/compute/additivity'
import { Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import { Companion } from '../../src/lib/data/companion'
import type { Measurement, Trajectory } from '../../src/lib/data/types'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const M = (o: Partial<Measurement>): Measurement => ({ entity_id: 'X-S-1-phospho', entity_kind: 'ptm_site', study_key: 'S', condition: null, replicate: 'r1', time: 0, time_unit: 'minutes', value: 0, value_type: 'log2_fc', baseline_time: 0, baseline_method: null, sigma: null, sigma_reason: null, error: null, error_type: null, n: null, uniprot_id: null, gene: null, ...o })
const T = (o: Partial<Trajectory>): Trajectory => ({ run_id: 'A', study_key: 'S', entity_id: 'X-S-1-phospho', protein: 'X', psite: 'S_1', layer: 'phospho', condition: null, time_min: 0, value_pred: 1, unit: 'fold change', scenario: 'fit', role: 'observed', ...o })

describe('residuals (computed by the atlas)', () => {
  const meas = [M({ time: 0, value: 1 }), M({ time: 5, value: 0.5 }), M({ time: 15, value: null }), M({ time: 30, value: 2 }), M({ time: 60, value: 1, time_unit: 'hours' })]
  const traj = [T({ time_min: 0, value_pred: 2 }), T({ time_min: 0, value_pred: 2 }), T({ time_min: 5, value_pred: 1 }), T({ time_min: 15, value_pred: 4 }), T({ time_min: 2.5, value_pred: 3 })]
  it('measured − log2(model) at shared measured times only, nulls and other units left out and counted', () => {
    const r = residuals('A', 'S', meas, traj)
    // by hand: t0: 1 − log2(2) = 0; t5: 0.5 − log2(1) = 0.5; t15 measured null; t30 no model value; t60 in hours
    expect(r.points.map((p) => [p.time_min, p.residual])).toEqual([[0, 0], [5, 0.5]])
    const why = Object.fromEntries(r.leftOut.map((l) => [l.reason, l.count]))
    expect(why['the measured value is null (missing)']).toBe(1)
    expect(why['the run has no fitted value at this entity, condition and measured time']).toBe(1)
    expect(why['the measured time unit is hours, not minutes']).toBe(1)
    expect(r.assumptions.length).toBe(1)
  })
  it('AIC and BIC by hand', () => {
    const r = residuals('A', 'S', meas, traj)
    const [f] = fitSummaries([r], { A: 1 })
    // n = 2, RSS = 0.25, RMSE = √0.125; AIC = 2·ln(0.125) + 2; BIC = 2·ln(0.125) + ln 2
    expect(f.n).toBe(2)
    expect(f.rss).toBe(0.25)
    expect(f.rmse).toBe(Math.sqrt(0.125))
    expect(f.aic).toBeCloseTo(2 * -3 * Math.LN2 + 2, 14)
    expect(f.bic).toBeCloseTo(2 * -3 * Math.LN2 + Math.LN2, 14)
    expect(f.dAic).toBe(0)
  })
  it('a model storing two different values at one time is not compared; a value ≤ 0 has no log2', () => {
    const r = residuals('A', 'S', [M({ time: 0, value: 1 }), M({ time: 5, value: 1 })], [T({ time_min: 0, value_pred: 2 }), T({ time_min: 0, value_pred: 3 }), T({ time_min: 5, value_pred: 0 })])
    expect(r.points).toEqual([])
    expect(r.leftOut.map((l) => l.reason).sort()).toEqual(['the model value is ≤ 0, so it has no log2', 'the run stores more than one value at this time (not compared)'])
  })
  it('only scenario fit, role observed series; layers join on entity kind', () => {
    const r = residuals('A', 'S', [M({ entity_kind: 'protein', entity_id: 'X', time: 0, value: 0 })], [T({ entity_id: 'X', layer: 'rna', time_min: 0, value_pred: 1 }), T({ entity_id: 'X', layer: 'protein', time_min: 0, value_pred: 1, role: 'unobserved' })])
    expect(r.points).toEqual([])
    const r2 = residuals('A', 'S', [M({ entity_kind: 'protein', entity_id: 'X', time: 0, value: 0 })], [T({ entity_id: 'X', layer: 'protein', time_min: 0, value_pred: 1 })])
    expect(r2.points[0].residual).toBe(0)
  })
  it('unknown unit pairs are not compared', () => {
    expect(comparisonScale('log2_fc', 'nM').ok).toBe(false)
    expect(comparisonScale('fold change', 'fold_change').ok).toBe(true)
  })
  it('rivals are compared on the measured values every run predicts', () => {
    const a = residuals('A', 'S', meas, traj)
    const b = residuals('B', 'S', meas, [T({ run_id: 'B', time_min: 0, value_pred: 1 })])
    const s = sharedPoints([a, b])
    expect(s.shared).toBe(1)
    expect(s.dropped).toEqual([1, 0])
    const f = fitSummaries(s.sets, { A: 1, B: 2 })
    // A at t0: residual 0 → RSS 0 → no AIC; B at t0: 1 − log2(1) = 1 → RSS 1, n 1: AIC = ln 1 + 4 = 4, BIC = 0 + 2·ln 1 = 0
    expect(f[0].aic).toBeNull()
    expect(f[0].note).toMatch(/RSS is 0/)
    expect(f[1].aic).toBe(4)
    expect(f[1].bic).toBe(0)
    expect(f[1].dAic).toBe(0)
  })
  it('sign pattern: mean over replicates per time, runs of one sign', () => {
    const pts = residuals('A', 'S',
      [M({ time: 0, value: 1.1 }), M({ time: 0, value: 1.3, replicate: 'r2' }), M({ time: 5, value: -0.1 }), M({ time: 15, value: -0.2 }), M({ time: 30, value: 0 })],
      [T({ time_min: 0, value_pred: 2 }), T({ time_min: 5, value_pred: 1 }), T({ time_min: 15, value_pred: 1 }), T({ time_min: 30, value_pred: 1 })]).points
    const [s] = signPatterns(pts)
    expect(s.pattern).toBe('+ − − 0')
    expect(s.runs).toBe(2)
    expect(s.longest).toBe(2)
    const [e] = entityFits(pts)
    // residuals: 0.1, 0.3, −0.1, −0.2, 0 (by hand, to rounding)
    const rs = [1.1 - 1, 1.3 - 1, -0.1, -0.2, 0]
    expect(e.n).toBe(5)
    expect(e.rmse).toBeCloseTo(Math.sqrt(rs.reduce((a, r) => a + r * r, 0) / 5), 15)
    expect(layerFits(pts)[0].layer).toBe('phospho')
  })
})

describe('k, the fitted parameters of a run (computed by the atlas)', () => {
  it('counts free rows of sample best, scenario fit', () => {
    const rows = [
      { scenario: 'fit', sample_id: 'best', status: 'interior', lower: 0, upper: 1 },
      { scenario: 'fit', sample_id: 'best', status: 'fixed_no_data_influence', lower: 1, upper: 1 },
      { scenario: 'fit', sample_id: 'best', status: 'above_resolvable_rate', lower: 0, upper: 2 },
      { scenario: 'fit', sample_id: 'best', status: 'interior', lower: 3, upper: 3 },
      { scenario: 'fit', sample_id: 's2', status: 'interior', lower: 0, upper: 1 },
      { scenario: 'knockout', sample_id: 'best', status: 'interior', lower: 0, upper: 1 },
    ]
    expect(fittedParameterCount(rows)).toEqual({ k: 2, total: 4, fixed: 2, sample: 'best' })
  })
})

describe('remove a regulator (computed by the atlas)', () => {
  const est = [{ target: 'g', time: 0, value: 3 }, { target: 'g', time: 1, value: 5 }, { target: 'h', time: 0, value: 1 }]
  const con = [
    { target: 'g', regulator: 'a', time: 0, contribution: 1 }, { target: 'g', regulator: 'b', time: 0, contribution: 2 },
    { target: 'g', regulator: 'a', time: 1, contribution: 4 }, { target: 'g', regulator: 'b', time: 1, contribution: 1 },
    { target: 'h', regulator: 'a', time: 0, contribution: 0.5 },
  ]
  it('offered only where estimate = Σ contributions', () => {
    const c = checkAdditivity(est, con)
    expect(c.get('g')!.ok).toBe(true)
    expect(c.get('h')!.ok).toBe(false)
    expect(removeRegulator(est, con, 'g', 'a')!.map((r) => r.without)).toEqual([2, 1])
    expect(removeRegulator(est, con, 'g', 'zz')).toBeNull()
  })
  it('a null contribution makes the target not checkable', () => {
    const c = checkAdditivity(est, [...con.slice(0, 4), { target: 'h', regulator: 'a', time: 0, contribution: null }])
    expect(c.get('h')!.ok).toBe(false)
    expect(c.get('h')!.reason).toMatch(/null/)
  })
})

describe.skipIf(!haveSnapshot)('demo snapshot: atlas computations', () => {
  const load = async () => new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))

  it('KinOpt: estimated = Σ contributions per site and time, to the stated bound (independent sum)', async () => {
    const a = await load()
    const run = (await a.runs()).runs.find((r) => (r.companions ?? []).some((c) => c.endsWith('.kinopt.zip')))!
    const path = `runs/${run.run_id}/${run.companions!.find((c) => c.endsWith('.kinopt.zip'))}`
    const k = await Companion.open(a.snap, path)
    const est = (await k.table('estimated')) as { site_id: string; time: number; value: number }[]
    const con = (await k.table('contributions')) as { site_id: string; kinase_id: string; time: number; contribution: number }[]
    // independent: sum with a plain object keyed by site and time
    const sum: Record<string, number> = {}
    for (const c of con) sum[`${c.site_id}@${c.time}`] = (sum[`${c.site_id}@${c.time}`] ?? 0) + c.contribution
    let worst = 0
    for (const e of est) worst = Math.max(worst, Math.abs(e.value - sum[`${e.site_id}@${e.time}`]) / Math.max(1, Math.abs(e.value)))
    expect(worst).toBeLessThanOrEqual(ADDITIVITY_BOUND)
    const chk = checkAdditivity(est.map((e) => ({ target: e.site_id, time: e.time, value: e.value })), con.map((c) => ({ target: c.site_id, regulator: c.kinase_id, time: c.time, contribution: c.contribution })))
    expect([...chk.values()].every((c) => c.ok)).toBe(true)
    expect(chk.size).toBe(new Set(est.map((e) => e.site_id)).size)
    // a site with two kinases: without one = the other's contribution
    const site = [...new Set(con.map((c) => c.site_id))].find((s) => new Set(con.filter((c) => c.site_id === s).map((c) => c.kinase_id)).size === 2)!
    const [x, y] = [...new Set(con.filter((c) => c.site_id === site).map((c) => c.kinase_id))]
    const rm = removeRegulator(est.map((e) => ({ target: e.site_id, time: e.time, value: e.value })), con.map((c) => ({ target: c.site_id, regulator: c.kinase_id, time: c.time, contribution: c.contribution })), site, x)!
    for (const r of rm) expect(Math.abs(r.without - con.find((c) => c.site_id === site && c.kinase_id === y && c.time === r.time)!.contribution)).toBeLessThanOrEqual(1e-12)
  })

  it('TFOpt: estimated = Σ contributions per mRNA; removing a TF reproduces TFOpt’s own knockout AUCs (trapezoid)', async () => {
    const a = await load()
    const run = (await a.runs()).runs.find((r) => (r.companions ?? []).some((c) => c.endsWith('.tfopt.zip')))!
    const t = await Companion.open(a.snap, `runs/${run.run_id}/${run.companions!.find((c) => c.endsWith('.tfopt.zip'))}`)
    const est = ((await t.table('estimated')) as { mrna: string; time: number; value: number }[]).map((e) => ({ target: e.mrna, time: e.time, value: e.value }))
    const con = ((await t.table('contributions')) as { mrna: string; tf: string; time: number; contribution: number }[]).map((c) => ({ target: c.mrna, regulator: c.tf, time: c.time, contribution: c.contribution }))
    const chk = checkAdditivity(est, con)
    expect([...chk.values()].every((c) => c.ok)).toBe(true)
    const ko = (await t.table('knockout_effects')) as { mrna: string; tf: string; baseline_auc: number; knockout_auc: number }[]
    expect(ko.length).toBeGreaterThan(0)
    const trap = (xs: number[], ys: number[]) => xs.slice(1).reduce((s, x, i) => s + ((x - xs[i]) * (ys[i + 1] + ys[i])) / 2, 0)
    for (const k of ko) {
      const rm = removeRegulator(est, con, k.mrna, k.tf)!
      const ts = rm.map((r) => r.time)
      expect(Math.abs(trap(ts, rm.map((r) => r.estimate)) - k.baseline_auc)).toBeLessThanOrEqual(1e-9 * Math.max(1, k.baseline_auc))
      expect(Math.abs(trap(ts, rm.map((r) => r.without)) - k.knockout_auc)).toBeLessThanOrEqual(1e-9 * Math.max(1, k.baseline_auc))
    }
  })

  it('residuals of each run against the export equal an independent computation', async () => {
    const a = await load()
    const runs = (await a.runs()).runs
    for (const run of runs) {
      const traj = await a.trajectoriesOfRun(run.run_id)
      const meas = await a.measurementsOfStudy(run.study_key)
      const r = residuals(run.run_id, run.study_key, meas, traj)
      // independent: a nested loop over every measured row and every trajectory row
      const kind: Record<string, string> = { phospho: 'ptm_site', protein: 'protein', rna: 'transcript' }
      const want: number[] = []
      for (const m of meas) {
        if (m.value === null || m.study_key !== run.study_key) continue
        const hits = traj.filter((t) => t.entity_id === m.entity_id && kind[t.layer ?? ''] === m.entity_kind && (t.condition ?? '') === (m.condition ?? '') && t.time_min === m.time && (t.scenario ?? 'fit') === 'fit' && (t.role ?? 'observed') === 'observed' && t.value_pred !== null)
        const vals = [...new Set(hits.map((h) => h.value_pred!))]
        if (vals.length !== 1 || vals[0] <= 0) continue
        want.push(m.value - Math.log2(vals[0]))
      }
      expect(r.points.map((p) => p.residual).sort((x, y) => x - y)).toEqual(want.sort((x, y) => x - y))
      expect(r.points.length).toBeGreaterThan(0)
    }
  })
})

describe('baselines (computed by the atlas)', () => {
  it('a run and a study stating different baselines are not compared on the log2 scale', async () => {
    const { baselinesOf } = await import('../../src/lib/compute/residuals')
    const run = { layers: [{ id: 'phospho', fold_change_baseline: { method: 'baseline_time', time: 0 } }] }
    const meas = [M({ time: 0, value: 1 })]
    const traj = [T({ time_min: 0, value_pred: 2 })]
    const same = residuals('A', 'S', meas, traj, baselinesOf(run, 0))
    expect(same.points.length).toBe(1)
    expect(same.assumptions[0]).toMatch(/the same baseline/)
    // two layers with the same stated baseline: one sentence that lists both
    const run2 = { layers: [{ id: 'phospho', fold_change_baseline: { method: 'baseline_time', time: 0 } }, { id: 'protein', fold_change_baseline: { method: 'baseline_time', time: 0 } }] }
    const meas2 = [M({ time: 0, value: 1 }), M({ entity_id: 'X', entity_kind: 'protein', time: 0, value: 1 })]
    const traj2 = [T({ time_min: 0, value_pred: 2 }), T({ entity_id: 'X', psite: null, layer: 'protein', time_min: 0, value_pred: 2 })]
    const both = residuals('A', 'S', meas2, traj2, baselinesOf(run2, 0))
    expect(both.points.length).toBe(2)
    expect(both.assumptions).toEqual(['the run states that its fold change (layers phospho and protein) is relative to time 0 (runs.json layers[].fold_change_baseline) and the study’s baseline time is 0: the same baseline.'])
    const other = residuals('A', 'S', meas, traj, baselinesOf(run, 5))
    expect(other.points.length).toBe(0)
    expect(other.leftOut[0].reason).toMatch(/relative to time 0/)
  })
})
