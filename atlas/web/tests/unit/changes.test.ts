// Change points of every curve of a card (src/lib/explore/changes.ts): found on the curve's own values (the engine's
// amounts, the measured values as stored), never on the page's scale; measured runs split at nulls; the snapshot's
// precomputed ones where the model does not run here. INVENTED names and values throughout.
import type { Atlas } from '../../src/lib/data/atlas'
import { legendCurves, skippedWords, storedChangepoints } from '../../src/lib/explore/changes'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import type { Measurement } from '../../src/lib/data/types'
import type { Knobs, Parity, SimResult } from '../../src/lib/engine/types'
import { cardCurves, type CardContext, type CardCurves, type MeasuredSeries } from '../../src/lib/explore/cards'
import { cardsDrawMarks, changePoints, finiteRuns, hoverWords, legendWords, scrubberMarks, spanRowsOn, type Mark, type StoredChangepoints } from '../../src/lib/explore/changes'
import { buildGraph } from '../../src/lib/explore/graph'
import type { Change } from '../../src/lib/wasm/changepoints'
import { folderFetcher } from './helpers'

const manifest = existsSync('public/wasm/manifest.json') ? JSON.parse(readFileSync('public/wasm/manifest.json', 'utf8')) : { modules: {} }
const haveCore = ['scalar', 'simd128', 'relaxed'].every((i) => manifest.modules[`atlas/atlas-core-${i}.wasm`] && !manifest.modules[`atlas/atlas-core-${i}.wasm`].missing)

/** A detector that records the series it is given and finds one change at index 1 of each. */
function recorder() {
  const seen: number[][] = []
  const detect = async (series: Float64Array[]): Promise<Change[][]> => {
    seen.push(...series.map((s) => [...s]))
    return series.map(() => [{ at: 1, from: 1, to: 1 }])
  }
  return { seen, detect }
}
const card = (key: string, sbml: string | null, measuredSeries: MeasuredSeries[] = []) => ({ key, sbml, measuredSeries }) as unknown as CardCurves
const sim = (values: Record<string, number[]>, times: number[]): SimResult => ({
  times: Float64Array.from(times), series: new Map(Object.entries(values).map(([k, v]) => [k, Float64Array.from(v)])), label: 'simulated by the atlas (sbmlsim-core 0.106.0)',
})

describe('change points of the curves', () => {
  it('the words: the legend exactly, the hover naming the curve', () => {
    expect(legendWords('fitted')).toBe('as fitted — change point (computed by the atlas, cpdust)')
    expect(legendWords('changed')).toBe('your change — change point (computed by the atlas, cpdust)')
    expect(legendWords('measured')).toBe('measured — change point (computed by the atlas, cpdust)')
    expect(hoverWords('measured', { after: 30, until: 60 })).toBe('measured: changes between t = 30 and 60')
    const of = (replicate: string | null, condition: string | null = null) => ({ replicate, condition })
    expect(hoverWords('measured', { after: 30, until: 60 }, [of('r1'), of('r2')])).toBe('measured: changes between t = 30 and 60 (replicates r1 and r2)')
    expect(hoverWords('fitted', { after: 29.5, until: 30 }, [of(null)])).toBe('as fitted: changes between t = 29.5 and 30')
    // a replicate named twice is named once
    expect(hoverWords('measured', { after: 5, until: 15 }, [of('r1'), of('r1'), of('r2'), of(null)])).toBe('measured: changes between t = 5 and 15 (replicates r1 and r2)')
    // the same replicate in two conditions: each condition named with its replicates, never mixed
    expect(hoverWords('measured', { after: 5, until: 15 }, [of('r1', 'B'), of('r1', 'A'), of('r2', 'A')])).toBe('measured: changes between t = 5 and 15 (condition A, replicates r1 and r2; condition B, replicate r1)')
    expect(hoverWords('measured', { after: 5, until: 15 }, [of(null, 'A')])).toBe('measured: changes between t = 5 and 15 (condition A)')
  })

  it('measured runs are split at nulls and short runs get no marks', async () => {
    // r1: a run of 3, a null, a run of 2 (too short), a NaN, a run of 4; r2: two values only
    const times = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    const r1: MeasuredSeries = { replicate: 'r1', condition: null, times, values: [1, 2, 3, null, 4, 5, NaN, 6, 7, 8, 9] }
    const r2: MeasuredSeries = { replicate: 'r2', condition: null, times: [0, 5], values: [1, 2] }
    expect(finiteRuns(r1.values)).toEqual([[0, 3], [4, 2], [7, 4]])
    const { seen, detect } = recorder()
    const m = await changePoints([card('site:A', null, [r1, r2])], false, { fitted: null, changed: null, detect })
    // each finite run of 3 or more on its own; nothing imputed, nothing joined across a gap
    expect(seen).toEqual([[1, 2, 3], [6, 7, 8, 9]])
    // each change mapped back to the series' own index and time; the time before it is in its own run
    expect(m.get('site:A:measured')).toEqual([
      { at: 1, from: 1, to: 1, t: 1, after: 0, until: 1, replicate: 'r1', condition: null },
      { at: 8, from: 8, to: 8, t: 8, after: 7, until: 8, replicate: 'r1', condition: null },
    ])
    expect(m.has('site:A:fitted')).toBe(false)
    // nothing to search: no call at all
    const none = recorder()
    expect((await changePoints([card('site:A', null, [r2])], false, { fitted: null, changed: null, detect: none.detect })).size).toBe(0)
    expect(none.seen).toEqual([])
    // a replicate with two values at one time is not a series
    const twice = recorder()
    await changePoints([card('site:A', null, [{ replicate: null, condition: null, times: [0, 1, 1, 2], values: [1, 2, 3, 4] }])], false, { fitted: null, changed: null, detect: twice.detect })
    expect(twice.seen).toEqual([])
  })

  it('as fitted and your change on the simulated grid, for the cards and the band’s other nodes; a gap splits them too', async () => {
    const fitted = sim({ X_A: [1, 1, 1, 5, 5, 5], R_A: [2, 2, NaN, 2, 3, 3], Kt_K: [1, 1, 2, 2, 2, 2] }, [0, 10, 20, 30, 40, 50])
    const changed = sim({ X_A: [1, 1, 1, 1, 1, 1] }, [0, 10, 20, 30, 40, 50])
    const { seen, detect } = recorder()
    const m = await changePoints([card('site:A', 'X_A'), card('mrna:A', 'R_A')], false, { fitted, changed, detect, nodes: [{ key: 'kinase:K', sbml_id: 'Kt_K' }, { key: 'site:A', sbml_id: 'X_A' }] })
    expect(seen).toEqual([[1, 1, 1, 5, 5, 5], [2, 2], [2, 3, 3], [1, 1, 2, 2, 2, 2], [1, 1, 1, 1, 1, 1]].filter((s) => s.length >= 3))
    expect(m.get('site:A:fitted')).toEqual([{ at: 1, from: 1, to: 1, t: 10, after: 0, until: 10, replicate: null, condition: null }])
    expect(m.get('mrna:A:fitted')).toEqual([{ at: 4, from: 4, to: 4, t: 40, after: 30, until: 40, replicate: null, condition: null }])
    expect(m.get('kinase:K:fitted')).toHaveLength(1)
    expect(m.get('site:A:changed')).toEqual([{ at: 1, from: 1, to: 1, t: 10, after: 0, until: 10, replicate: null, condition: null }])
  })

  it('unavailable falls back to the snapshot’s change points', async () => {
    // the stored fit (storedResult): its times, a missing value before a change
    const stored = sim({ X_A: [1, 1, NaN, 4, 4, 4], R_A: [1, 2, 3, 4, 5, 6] }, [0, 5, 15, 30, 60, 120])
    const file: StoredChangepoints = {
      format: 'chronosptm-atlas-changepoints/1', time_unit: 'min',
      series: [
        { sbml_id: 'X_A', scenario: 'fit', changes: [[30, 30, 30]], gaps: 1 },
        { sbml_id: 'R_A', scenario: 'fit', changes: [[15, 5, 30]] },
        { sbml_id: 'R_A', scenario: 'knockout', changes: [[60, 60, 60]] },
      ],
    }
    const meas: MeasuredSeries = { replicate: 'r1', condition: null, times: [0, 5, 15, 30], values: [0, 0, 1, 1] }
    const { seen, detect } = recorder()
    const m = await changePoints([card('site:A', 'X_A', [meas]), card('mrna:A', 'R_A'), card('kinase:K', null)], true, { fitted: stored, changed: sim({ X_A: [9, 9, 9, 9, 9, 9] }, [0, 5, 15, 30, 60, 120]), stored: file, detect })
    // the model's marks are the snapshot's, on the stored times (the time before: the last stored value before it)
    expect(m.get('site:A:fitted')).toEqual([{ at: 3, from: 3, to: 3, t: 30, after: 5, until: 30, replicate: null, condition: null }])
    expect(m.get('mrna:A:fitted')).toEqual([{ at: 2, from: 1, to: 3, t: 15, after: 0, until: 30, replicate: null, condition: null }])
    // no simulation, so no your change; the model's curves are not searched here, the measured values still are
    expect(m.has('site:A:changed')).toBe(false)
    expect(seen).toEqual([[0, 0, 1, 1]])
    expect(m.get('site:A:measured')).toHaveLength(1)
    // a snapshot without the file: no model marks
    expect((await changePoints([card('site:A', 'X_A')], true, { fitted: stored, changed: null, stored: null, detect })).size).toBe(0)
  })
})

// ------------------------------------------------------------------ on the cards, with atlas-core's own detector
const none = { ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }
const KNOBS: Knobs = {
  parameters: [], kinases: [{ id: 'K1', label: null, ...none }], genes: [{ id: 'P1', label: null, A: null }],
  sites: [{ id: 'P1_S_5', gene: 'P1', label: 'S_5' }],
  edges: [{ kind: 'kinase-site', from: 'K1', to: 'P1_S_5', param: 'w1', value: 1 }],
  species: [{ sbml_id: 'Kt_K1', kind: 'kinase', entity_id: null }, { sbml_id: 'X_P1_S_5', kind: 'site', entity_id: 'P1-S-5-phospho' }],
  omitted: [], t_end: 110, measured_times: [0, 10, 20, 30, 40, 50, 60, 70], time_unit: 'min', solver: { atol: 1e-8, rtol: 1e-8, max_steps: null, from: {} },
  reaction_pairs: [], unpaired: [],
}
const PARITY = {
  reproduces: true, atol: 1e-8, rtol: 1e-8, factor: 100,
  series: [{ layer: 'phospho', protein: 'P1', psite: 'S_5', role: 'observed', sbml_id: 'X_P1_S_5', scale: 'fold change over t = 0', n: 3, n_failed: 0, max_abs_diff: 0 }],
} as unknown as Parity
const meas = (t: number, value: number | null, replicate: string): Measurement => ({
  entity_id: 'P1-S-5-phospho', entity_kind: 'ptm_site', study_key: 'S1', condition: null, replicate, time: t, time_unit: 'minutes', value, value_type: 'log2_fc', baseline_time: 0,
  baseline_method: null, sigma: null, sigma_reason: null, error: null, error_type: null, n: null, uniprot_id: 'P1', gene: 'GENEA',
})
// a step in each replicate; r1 has a null, so two runs; one value is ≤ 0 in fold change's log2 sense (no log2 on log2: its
// mark must not move)
const steps = [0, 0.1, 0, 0.05, 2, 2.1, 1.95, 2]
const MEASURED: Measurement[] = [
  ...steps.map((v, i) => meas(i * 10, v, 'r2')),
  ...[0, 0.1, 0, 0.05, null, 2, 2.1, 1.95, 2.05, 2, 1.9].map((v, i) => meas(i * 10, v, 'r1')),
]
const TIMES = Array.from({ length: 12 }, (_, i) => i * 10)
const FITTED = sim({ Kt_K1: TIMES.map(() => 1), X_P1_S_5: TIMES.map((t) => (t < 40 ? 0.5 : 4)) }, TIMES)
const CHANGED = sim({ Kt_K1: TIMES.map(() => 1), X_P1_S_5: TIMES.map((t) => (t < 70 ? 0.5 : 0.25)) }, TIMES)

describe('the scrubber’s marks', () => {
  const mark = (t: number): Mark => ({ at: 0, from: 0, to: 0, t, after: t - 1, until: t, replicate: null, condition: null })
  it('one per time and curve of the cards, within the run, in time order', () => {
    const marks = new Map<string, Mark[]>([
      ['A:fitted', [mark(30), mark(5)]], ['B:fitted', [mark(30)]], ['A:changed', [mark(30)]],
      ['A:measured', [mark(15), mark(15), mark(500)]], ['C:fitted', [mark(1)]],
    ])
    expect(scrubberMarks([card('A', 'x'), card('B', 'y')], marks, 0, 240)).toEqual([
      { t: 5, curve: 'fitted' }, { t: 15, curve: 'measured' }, { t: 30, curve: 'fitted' }, { t: 30, curve: 'changed' },
    ])
  })
})

describe('whether the cards draw a change point (the CSV says so only then)', () => {
  const mark = (t: number): Mark => ({ at: 0, from: 0, to: 0, t, after: t - 1, until: t, replicate: null, condition: null })
  const c = (key: string, o: Partial<CardCurves>) => ({ key, fitted: null, changed: null, measuredSeries: [], ...o }) as unknown as CardCurves
  const series = { replicate: 'r1', condition: null, times: [0, 10], values: [0, 1] }
  it('only a mark of a curve a card draws, within the run', () => {
    // marks of band nodes that are no card's: none drawn
    expect(cardsDrawMarks([c('A', { fitted: [] })], new Map([['B:fitted', [mark(30)]]]), 0, 240)).toBe(false)
    // a card's marks of a curve it does not draw (your change, measured): none drawn
    expect(cardsDrawMarks([c('A', { fitted: [] })], new Map([['A:changed', [mark(30)]], ['A:measured', [mark(30)]]]), 0, 240)).toBe(false)
    // outside the run: none
    expect(cardsDrawMarks([c('A', { fitted: [] })], new Map([['A:fitted', [mark(500)]]]), 0, 240)).toBe(false)
    expect(cardsDrawMarks([c('A', { fitted: [] })], new Map([['A:fitted', [mark(30)]]]), 0, 240)).toBe(true)
    expect(cardsDrawMarks([c('A', { changed: [] })], new Map([['A:changed', [mark(30)]]]), 0, 240)).toBe(true)
    expect(cardsDrawMarks([c('A', { measuredSeries: [series] })], new Map([['A:measured', [mark(5)]]]), 0, 240)).toBe(true)
  })
})

describe.skipIf(!haveCore)('change points on the cards, with atlas-core', () => {
  beforeAll(() => vi.stubGlobal('fetch', folderFetcher('public')))
  afterAll(() => vi.unstubAllGlobals())
  const graph = buildGraph(KNOBS)
  const node = graph.nodes.find((n) => n.key === 'site:P1_S_5')!
  const ctx = (scale: 'fc' | 'log2'): CardContext => ({
    knobs: KNOBS, parity: PARITY, graph, entities: [], studyKey: 'S1', measured: MEASURED, fitted: FITTED, fittedFrom: 'simulated', changed: CHANGED, units: {}, scale,
  })

  it('found on the curve’s own values: switching the scale moves no mark', async () => {
    const fc = cardCurves(node, ctx('fc')), log2 = cardCurves(node, ctx('log2'))
    // the cards draw different values; their change points are the same
    expect(fc.fitted).not.toEqual(log2.fitted)
    const a = await changePoints([fc], false, { fitted: FITTED, changed: CHANGED })
    const b = await changePoints([log2], false, { fitted: FITTED, changed: CHANGED })
    expect(b).toEqual(a)
    expect(a.get('site:P1_S_5:fitted')?.map((m) => m.t)).toEqual([40])
    expect(a.get('site:P1_S_5:changed')?.map((m) => m.t)).toEqual([70])
    // measured as stored, each replicate on its own: r1's null falls at its step, so no change spans the gap; r2's step is found
    expect(fc.measuredSeries.map((s) => s.replicate).sort()).toEqual(['r1', 'r2'])
    const measured = a.get('site:P1_S_5:measured')!
    expect(measured.map((m) => [m.replicate, m.after, m.until])).toEqual([['r2', 30, 40]])
    // the stored values, never the page's (2^value on fold change)
    expect(fc.measuredSeries.find((s) => s.replicate === 'r2')!.values).toEqual(steps)
  })
})

describe('the legend and the notes of the marks', () => {
  const card = (o: Partial<CardCurves>) => ({ fitted: null, changed: null, measured: [], measuredSeries: [], ...o }) as unknown as CardCurves
  const series = (times: number[]) => ({ replicate: 'r1', condition: null, times, values: times.map(() => 1) })
  it('names measured where a series is searched, though none of its values is drawn on this scale', () => {
    expect(legendCurves([card({ fitted: [], measuredSeries: [series([0, 5, 15])] })])).toEqual(['fitted', 'measured'])
    expect(legendCurves([card({ changed: [] })])).toEqual(['changed'])
  })
  it('says which measured series are not searched', () => {
    expect(skippedWords([series([0, 5, 15])])).toEqual([])
    expect(skippedWords([series([0, 5])])).toEqual(['measured runs of fewer than 3 values have no change point'])
    expect(skippedWords([series([0, 5, 5])])).toEqual(['a measured series whose times do not strictly increase has no change point'])
  })
})

describe('the stored change points (engine/changepoints.json)', () => {
  const atlas = (has: boolean, read: () => Promise<unknown>) => ({ snap: { has: () => has, json: read } }) as unknown as Atlas
  it('none where the snapshot has no such file', async () => {
    expect(await storedChangepoints(atlas(false, () => Promise.reject(new Error('unused'))), 'runs/a/engine')).toEqual({ file: null, why: null })
  })
  it('a read that fails is said as such, not as a file the snapshot does not store, and tried again; one in flight is shared', async () => {
    let reads = 0
    const a = atlas(true, () => (++reads === 1 ? Promise.reject(new Error('HTTP 503')) : Promise.resolve({ series: [] })))
    const [one, two] = await Promise.all([storedChangepoints(a, 'runs/a/engine'), storedChangepoints(a, 'runs/a/engine')])
    expect(reads).toBe(1)
    expect(one).toEqual({ file: null, why: 'The stored change points (engine/changepoints.json) could not be read (HTTP 503), so only the measured values have them.' })
    expect(two).toEqual(one)
    expect(await storedChangepoints(a, 'runs/a/engine')).toEqual({ file: { series: [] }, why: null })
    expect(reads).toBe(2)
  })
})

describe('the rows of measured’s spans under a card’s time axis', () => {
  // three spans over a run of 0–240 min: 0–20, 30–50 and 45–60
  const spans = [{ after: 0, until: 20 }, { after: 30, until: 50 }, { after: 45, until: 60 }]
  it('puts a span on the first row whose last span ends more than 8 px before it, on the axis it is drawn on', () => {
    // on 600 px (2.5 px a minute): 25 px from 0–20's end to 30–50's start, one row; 45–60 overlaps 30–50, a second
    expect(spanRowsOn(spans, 0, 240, 600)).toEqual([0, 0, 1])
    // on 120 px (0.5 px a minute): 5 px from 0–20 to 30–50, a second row; 45–60 starts 12.5 px after 0–20 ends
    expect(spanRowsOn(spans, 0, 240, 120)).toEqual([0, 1, 0])
    // on 60 px: no two more than 8 px apart, three rows
    expect(spanRowsOn(spans, 0, 240, 60)).toEqual([0, 1, 2])
  })
  it('a wider axis takes fewer rows where spans that are close on a narrow one are apart on it', () => {
    const close = [{ after: 0, until: 10 }, { after: 14, until: 30 }]
    // 4 min apart: 2 px on 120 px (a second row), 10 px on 600 px (one row)
    expect(spanRowsOn(close, 0, 240, 120)).toEqual([0, 1])
    expect(spanRowsOn(close, 0, 240, 600)).toEqual([0, 0])
  })
})
