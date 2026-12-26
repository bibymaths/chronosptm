// The distance to the measured data on the Model page (src/lib/explore/distance.ts): the compute/residuals.ts rules
// (measured minus model at the measured times, nothing imputed, every value left out counted with its reason), summed
// by atlas-core's rss_batch with every entity in one call. On INVENTED rows, and on the demo snapshot's run-open-1
// (INVENTED data): the stored fit gives runs/distances.json, and the engine's simulation of the fitted model gives the
// same within what parity.json allows.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { baselinesOf, residuals, summarize, type LeftOut } from '../../src/lib/compute/residuals'
import { Atlas } from '../../src/lib/data/atlas'
import { Snapshot } from '../../src/lib/data/snapshot'
import type { Measurement, Trajectory } from '../../src/lib/data/types'
import { closeEngine, openModel, simulate, useHost } from '../../src/lib/engine/engine'
import type { ModelHandle, Parity, SimResult } from '../../src/lib/engine/types'
import { distance, fmtDistance, simulatedRows, type Distance } from '../../src/lib/explore/distance'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

/** nSeries of every rssBatch call, to see that the entities go in one call */
const calls = vi.hoisted(() => [] as number[])
vi.mock('../../src/lib/wasm/rss', async (original) => {
  const m = await original<typeof import('../../src/lib/wasm/rss')>()
  return { ...m, rssBatch: (a: Float64Array, b: Float64Array, nSeries: number, nPoints: number) => (calls.push(nSeries), m.rssBatch(a, b, nSeries, nPoints)) }
})

const manifestPath = 'public/wasm/manifest.json'
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { modules: {} }
const haveCore = ['scalar', 'simd128', 'relaxed'].every((i) => manifest.modules[`atlas/atlas-core-${i}.wasm`] && !manifest.modules[`atlas/atlas-core-${i}.wasm`].missing)

const M = (o: Partial<Measurement>): Measurement => ({ entity_id: 'X-S-1-phospho', entity_kind: 'ptm_site', study_key: 'S', condition: null, replicate: 'r1', time: 0, time_unit: 'minutes', value: 0, value_type: 'log2_fc', baseline_time: 0, baseline_method: null, sigma: null, sigma_reason: null, error: null, error_type: null, n: null, uniprot_id: null, gene: null, ...o })
const T = (o: Partial<Trajectory>): Trajectory => ({ run_id: 'A', study_key: 'S', entity_id: 'X-S-1-phospho', protein: 'X', psite: 'S_1', layer: 'phospho', condition: null, time_min: 0, value_pred: 1, unit: 'fold change', scenario: 'fit', sample_id: 'best', role: 'observed', ...o })
const RUN = { runId: 'A', studyKey: 'S', baselines: null }
const close = (got: number | null, want: number | null) => (want === null ? got === null : got !== null && Math.abs(got - want) <= 1e-12 * Math.abs(want))
const reasons = (l: LeftOut[]) => Object.fromEntries(l.map((x) => [x.reason, x.count]))

describe.skipIf(!haveCore)('the distance to the measured data (invented rows)', () => {
  beforeAll(() => vi.stubGlobal('fetch', folderFetcher('public')))
  afterAll(() => vi.unstubAllGlobals())

  it('distance leaves nulls out and counts them', async () => {
    // X: measured at 0, 30, 60 (two replicates); r2 at 30 is null and r2 at 60 is not finite; the model's value at 60 is
    // null. Y: one value at a time the run has no value for, one value of another study. Z: nothing the run holds.
    const traj = [T({ time_min: 0, value_pred: 1 }), T({ time_min: 30, value_pred: 2 }), T({ time_min: 60, value_pred: null }),
      T({ entity_id: 'Y-T-2-phospho', psite: 'T_2', time_min: 0, value_pred: 1 }), T({ entity_id: 'Y-T-2-phospho', psite: 'T_2', time_min: 30, value_pred: 0.5 })]
    const meas = [
      M({ time: 0, value: 0.1 }), M({ time: 0, value: -0.2, replicate: 'r2' }), M({ time: 30, value: 1.5 }), M({ time: 30, value: null, replicate: 'r2' }),
      M({ time: 60, value: 0.3 }), M({ time: 60, value: Number.NaN, replicate: 'r2' }),
      M({ entity_id: 'Y-T-2-phospho', time: 30, value: -0.5 }), M({ entity_id: 'Y-T-2-phospho', time: 45, value: 0.7 }), M({ entity_id: 'Y-T-2-phospho', time: 0, value: 9, study_key: 'OTHER' }),
      M({ entity_id: 'Z-S-3-phospho', time: 0, value: 1 }),
    ]
    calls.length = 0
    const d = await distance(meas, traj, RUN)
    // one rssBatch call for every entity, one for the total
    expect(calls).toEqual([2, 1])
    expect(d.entities.map((e) => [e.entity_id, e.entity_kind])).toEqual([['X-S-1-phospho', 'ptm_site'], ['Y-T-2-phospho', 'ptm_site']])
    const [x, y] = d.entities
    // X: (0.1 − 0)² + (−0.2 − 0)² + (1.5 − 1)² = 0.01 + 0.04 + 0.25
    expect(close(x.rss, 0.3)).toBe(true)
    expect([x.n, x.left_out]).toEqual([3, 3])
    expect(reasons(x.reasons)).toEqual({ 'the measured value is null (missing)': 1, 'the measured value is not finite': 1, 'the run’s value at this time is null': 1 })
    // Y: (−0.5 − log2 0.5)² = 0.25; the value at 45 min has no fitted value; another study's is not this run's
    expect(close(y.rss, 0.25)).toBe(true)
    expect([y.n, y.left_out]).toEqual([1, 1])
    expect(reasons(y.reasons)).toEqual({ 'the run has no fitted value at this entity, condition and measured time': 1 })
    // the total: every pair of the run, and every value left out, Z's too
    expect(close(d.total.rss, 0.55)).toBe(true)
    expect([d.total.n, d.total.left_out]).toEqual([4, 5])
    expect(reasons(d.total.reasons)).toEqual({ ...reasons(x.reasons), 'the run has no fitted value at this entity, condition and measured time': 2 })
    // the same as residuals() and summarize()
    const r = residuals('A', 'S', meas, traj)
    expect(close(d.total.rss, summarize(r.points.map((p) => p.residual)).rss)).toBe(true)
    expect(reasons(d.total.reasons)).toEqual(reasons(r.leftOut))
    // an entity whose values are all left out has no distance: null, never 0
    const only = await distance([M({ time: 60, value: 0.3 })], traj, RUN)
    expect(only.entities).toEqual([{ entity_id: 'X-S-1-phospho', entity_kind: 'ptm_site', rss: null, n: 0, left_out: 1, reasons: [{ reason: 'the run’s value at this time is null', count: 1 }] }])
    expect(only.total).toEqual({ rss: null, n: 0, left_out: 1, reasons: [{ reason: 'the run’s value at this time is null', count: 1 }] })
    const empty = await distance([], traj, RUN)
    expect(empty).toEqual({ total: { rss: null, n: 0, left_out: 0, reasons: [] }, entities: [] })
  })

  it('an unobserved series beside an observed one says nothing about the observed one’s point', async () => {
    // (residuals() compares observed series only, so only those can say why a point has no simulated value)
    const rows = [T({ time_min: 0, value_pred: 2 }), { ...T({ time_min: 0, value_pred: null, role: 'unobserved' }), why: 'of the unobserved series' }]
    const d = await distance([M({ time: 0, value: 1 })], rows, RUN)
    expect([d.total.n, d.total.left_out]).toEqual([1, 0])
  })

  it('a measured log2 fold change against a model fold change is compared on the log2 scale', async () => {
    // (the page's scale is no input of distance(): the Explorer's e2e checks that the chip reads the same on both)
    const traj = [T({ time_min: 0, value_pred: 1 }), T({ time_min: 30, value_pred: 2 }), T({ time_min: 60, value_pred: 0.5 })]
    const meas = [M({ time: 0, value: 0.1 }), M({ time: 30, value: 1.5 }), M({ time: 60, value: -0.5 })]
    // (0.1 − 0)² + (1.5 − 1)² + (−0.5 − (−1))²
    expect(close((await distance(meas, traj, RUN)).total.rss, 0.51)).toBe(true)
  })

  it("a simulation in the stored fit's place: the same points, its values on the stored scale; log2 of the solver's noise is left out", async () => {
    const parity = { atol: 1e-8, rtol: 1e-8, factor: 100, settings: { absolute_tolerance: { scalar: 1e-8 } }, series: [
      { layer: 'phospho', protein: 'X', psite: 'S_1', role: 'observed', sbml_id: 'X_S_1', scale: 'fold change over t = 0', n: 3, n_failed: 0, max_abs_diff: 0 },
      { layer: 'protein', protein: 'X', psite: null, role: 'observed', sbml_id: 'P_X', scale: 'as stored', n: 3, n_failed: 0, max_abs_diff: 0 },
    ] } as unknown as Parity
    const stored = [0, 30, 60].flatMap((t) => [T({ time_min: t }), T({ entity_id: 'X', psite: null, layer: 'protein', time_min: t, unit: 'invented unit' }),
      T({ time_min: t, sample_id: 's2' }), T({ time_min: t, condition: 'other' })])
    const sim: SimResult = {
      times: Float64Array.from([0, 15, 30, 60]), label: 'simulated by the atlas (sbmlsim-core 0.106.0)',
      series: new Map([['X_S_1', Float64Array.from([0.5, 0.7, 1, 1e-12])], ['P_X', Float64Array.from([3, 3, 4, 5])]]),
    }
    const rows = simulatedRows(sim, stored, parity)
    // the fit's rows only (best sample, no condition), each with the simulation on its scale: X_S_1 over its value at t = 0
    expect(rows.map((r) => [r.layer, r.time_min, r.value_pred, r.unit])).toEqual([
      ['phospho', 0, 1, 'fold change'], ['protein', 0, 3, 'invented unit'], ['phospho', 30, 2, 'fold change'], ['protein', 30, 4, 'invented unit'],
      ['phospho', 60, 2e-12, 'fold change'], ['protein', 60, 5, 'invented unit'],
    ])
    const meas = [M({ time: 0, value: 0 }), M({ time: 30, value: 1 }), M({ time: 60, value: 1 })]
    const d = await distance(meas, rows, RUN)
    // 1e-12 is at or below atol: its log2 (about −39) would be the solver's noise, so that value is left out and said why
    expect([d.total.n, d.total.rss]).toEqual([2, 0])
    expect(d.total.reasons).toEqual([{ reason: "the model's amount at this time is at or below the solver's tolerance (atol 1e-8), so it has no log2", count: 1 }])
    // a model whose amount is 0 (or at or below atol) at the baseline time has no fold change: no value, never a ratio over noise
    const zero = simulatedRows({ ...sim, series: new Map([['X_S_1', Float64Array.from([5e-9, 1, 1, 1])]]) }, stored, parity)
    expect(zero.filter((r) => r.layer === 'phospho').map((r) => r.value_pred)).toEqual([null, null, null])
    // and the distance says why in the cards' words, not that "the run's value" is null
    const why = await distance(meas, zero.filter((r) => r.layer === 'phospho'), RUN)
    expect(why.total.reasons).toEqual([{ reason: "the simulation has no fold change: its amount at the baseline time t = 0 is at or below the solver's tolerance (atol 1e-8)", count: 3 }])
    expect([why.total.n, why.total.left_out, why.entities[0].left_out]).toEqual([0, 3, 3])
  })
})

const RUN_ID = 'run-open-1'

describe.skipIf(!haveCore || !haveSnapshot)('the distance of run-open-1 (demo snapshot)', () => {
  let atlas: Atlas
  let h: ModelHandle
  let stored: Trajectory[]
  let meas: Measurement[]
  let run: { runId: string; studyKey: string; baselines: ReturnType<typeof baselinesOf> }

  beforeAll(async () => {
    vi.stubGlobal('fetch', folderFetcher('public'))
    const fileFetcher = async (url: string) => {
      const path = fileURLToPath(url)
      return existsSync(path) ? new Response(new Uint8Array(readFileSync(path)) as BodyInit) : new Response('not found', { status: 404 })
    }
    useHost({ base: pathToFileURL(resolve('public')).href + '/', fetcher: fileFetcher, createWorker: (url) => new Worker(url), workers: 2 })
    atlas = new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))
    const opened = await openModel(RUN_ID, atlas)
    if (!('knobs' in opened)) throw new Error(opened.detail)
    h = opened
    const entry = (await atlas.run(RUN_ID))!
    stored = await atlas.trajectoriesOfRun(RUN_ID)
    meas = await atlas.measurementsOfStudy(entry.study_key)
    run = { runId: RUN_ID, studyKey: entry.study_key, baselines: baselinesOf(entry, (await atlas.study(entry.study_key))?.baseline_time ?? null) }
  })
  afterAll(() => {
    closeEngine()
    vi.unstubAllGlobals()
  })

  it("distance of the fitted scenario equals the atlas's residual RSS of the stored run", async () => {
    interface Pre { total: Distance & { left_out: unknown }; entities: { entity_id: string; entity_kind: string; rss: number | null; n: number; left_out: LeftOut[] }[] }
    const pre = (await atlas.snap.json<{ runs: ({ run_id: string } & Pre)[] }>('runs/distances.json')).runs.find((r) => r.run_id === RUN_ID)!
    // the stored fit: runs/distances.json, entity for entity (atlas-build's precompute, the same rules in Python)
    const fromStored = await distance(meas, stored, run)
    expect(fromStored.entities.map((e) => `${e.entity_id} ${e.entity_kind}`)).toEqual(pre.entities.map((e) => `${e.entity_id} ${e.entity_kind}`))
    for (const [i, e] of fromStored.entities.entries()) {
      expect(close(e.rss, pre.entities[i].rss), `${e.entity_id}: ${e.rss} vs ${pre.entities[i].rss}`).toBe(true)
      expect([e.n, reasons(e.reasons), e.left_out]).toEqual([pre.entities[i].n, reasons(pre.entities[i].left_out), pre.entities[i].left_out.reduce((a, l) => a + l.count, 0)])
    }
    const preTotal = pre.total as unknown as { rss: number; n: number; left_out: LeftOut[] }
    expect(close(fromStored.total.rss, preTotal.rss)).toBe(true)
    expect([fromStored.total.n, reasons(fromStored.total.reasons)]).toEqual([preTotal.n, reasons(preTotal.left_out)])
    expect(fromStored.total.n).toBeGreaterThan(20)

    // the engine's simulation of the fitted model, in the stored fit's place: the same points and reasons, and an RSS
    // that differs only as much as parity.json's rule lets the simulation differ from the stored values
    const fit = await simulate(h, { experiments: [], params: {} })
    if (!('times' in fit)) throw new Error(fit.message)
    const fromSim = await distance(meas, simulatedRows(fit, stored, h.parity), run)
    expect(fromSim.entities.map((e) => [e.entity_id, e.entity_kind, e.n, reasons(e.reasons)])).toEqual(fromStored.entities.map((e) => [e.entity_id, e.entity_kind, e.n, reasons(e.reasons)]))
    const r = residuals(RUN_ID, run.studyKey, meas, stored, run.baselines)
    /** |Δ Σ r²| ≤ Σ (2|r|·d + d²), d the largest log2 difference parity allows at that stored fold change */
    const bound = (ps: typeof r.points) => ps.reduce((acc, p) => {
      const allowed = h.parity.factor * (h.parity.atol + h.parity.rtol * Math.abs(p.model_pred))
      const d = -Math.log2(1 - allowed / p.model_pred)
      return acc + 2 * Math.abs(p.residual) * d + d * d
    }, 0)
    const total = bound(r.points)
    expect(total).toBeGreaterThan(0)
    expect(total / fromStored.total.rss!).toBeLessThan(1e-4)
    expect(Math.abs(fromSim.total.rss! - fromStored.total.rss!)).toBeLessThanOrEqual(total + 1e-12 * fromStored.total.rss!)
    for (const [i, e] of fromSim.entities.entries()) {
      const b = bound(r.points.filter((p) => p.entity_id === e.entity_id && p.entity_kind === e.entity_kind))
      expect(Math.abs(e.rss! - fromStored.entities[i].rss!), e.entity_id).toBeLessThanOrEqual(b + 1e-12 * fromStored.entities[i].rss!)
    }
  })
})

describe('the distance in words', () => {
  it('one formatter for the chip and the Changes table: 3 significant digits; none compared is said, never 0', () => {
    expect(fmtDistance(97.99483576052181)).toBe('98')
    expect(fmtDistance(12.181800064131876)).toBe('12.2')
    expect(fmtDistance(2.2367658424659056)).toBe('2.24')
    expect(fmtDistance(12345.6)).toBe('12300')
    expect(fmtDistance(0)).toBe('0')
    expect(fmtDistance(0.000123456)).toBe('1.23e-4')
    expect(fmtDistance(null)).toBe('none compared')
  })
})
