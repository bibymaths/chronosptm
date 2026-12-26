// The Explorer's page state (src/lib/explore/url.ts), its panel sizes (panels.ts), the curve cards' values and CSV
// (cards.ts) and the re-opening of an evicted model (model.ts), in node. INVENTED names and values throughout.
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Entity, Measurement, Trajectory } from '../../src/lib/data/types'
import type { Knobs, ModelHandle, Parity, SimResult } from '../../src/lib/engine/types'
import { buildGraph } from '../../src/lib/explore/graph'
import { DEFAULT_STATE, leaveChange, readState, shareState, withDelta, writeState, type ExploreState } from '../../src/lib/explore/url'
import { clampSizes, DEFAULT_SIZES, loadSizes, PANEL, saveSizes, shownPanels } from '../../src/lib/explore/panels'
import { cardCurves, cardNodes, csvSources, curvesCsv, DELTA_NOTE, deltaLines, modelEntities, nearestMeasured, nodeMeasured, resolveEntity, sampleWords, scaledCurves, solverAtol, storedResult, type CardContext, type CardCurves } from '../../src/lib/explore/cards'
import { deltaDomain } from '../../src/lib/explore/dosefan'
import { nodeCard, type MeasuredNear } from '../../src/lib/explore/netFrame'
import { opensWords } from '../../src/lib/explore/opens'
import { openSafely, simulateHeld } from '../../src/lib/explore/model'
import { IntegrityError } from '../../src/lib/data/snapshot'
import { WasmRefused } from '../../src/lib/wasm/load'

// ------------------------------------------------------------------ url.ts
describe('the page state in the URL', () => {
  it('defaults write nothing and read back as the defaults', () => {
    expect(writeState(DEFAULT_STATE)).toBe('')
    expect(readState({})).toEqual(DEFAULT_STATE)
  })

  it('every field round-trips', () => {
    const s: ExploreState = { style: 'sbgn', net: 'open', plots: 'closed', knobs: 'closed', t: 47.5, cp: true, dd: true, scale: 'log2', lx: true, ly: false, entity: 'P10001-S-5-phospho', view: 'changed', derived: true, sim: { k: 7, pool: 'measured' }, zen: true, flow: true, zknobs: 'closed', x: '[["dose",["knockout","K10001"]]]' }
    const q = writeState(s)
    expect(readState(Object.fromEntries(new URLSearchParams(q)))).toEqual(s)
    // a fixed order, so one view is one link
    expect(q.split('&').map((kv) => kv.split('=')[0])).toEqual(['entity', 'view', 'derived', 'style', 'net', 'plots', 'knobs', 't', 'cp', 'dd', 'scale', 'lx', 'sim', 'zen', 'zknobs', 'x'])
  })

  it('zen=flow is Zen in Flow, zen=1 stays Orbit, and Flow is not written once Zen is left', () => {
    const flow: ExploreState = { ...DEFAULT_STATE, zen: true, flow: true }
    expect(writeState(flow)).toBe('zen=flow')
    expect(readState({ zen: 'flow' })).toEqual(flow)
    expect(readState({ zen: '1' })).toEqual({ ...DEFAULT_STATE, zen: true })
    expect(writeState({ ...flow, zen: false })).toBe('')
    const dropped: string[] = []
    expect(readState({ zen: 'orbit' }, dropped)).toEqual(DEFAULT_STATE)
    expect(dropped).toEqual(['zen=orbit (not 1 or flow)'])
  })

  it("Zen's knobs fold (zknobs) round-trips apart from the Explorer's, is shared, and open is left out", () => {
    expect(DEFAULT_STATE.zknobs).toBe('open')
    const folded: ExploreState = { ...DEFAULT_STATE, zen: true, zknobs: 'closed' }
    expect(writeState(folded)).toBe('zen=1&zknobs=closed')
    expect(readState({ zen: '1', zknobs: 'closed' })).toEqual(folded)
    // the Explorer's own fold is another: each keeps its own
    expect(readState({ knobs: 'closed', zen: '1' })).toEqual({ ...DEFAULT_STATE, knobs: 'closed', zen: true })
    expect(writeState({ ...DEFAULT_STATE, knobs: 'closed', zknobs: 'closed' })).toBe('knobs=closed&zknobs=closed')
    // open is the default: never written, and read as the default when a link names it
    expect(writeState({ ...DEFAULT_STATE, zen: true, zknobs: 'open' })).toBe('zen=1')
    expect(readState({ zen: '1', zknobs: 'open' })).toEqual({ ...DEFAULT_STATE, zen: true })
    // kept while Zen is left (the Explorer's view keeps it for Zen's next opening, as Zen keeps cp and sim)
    expect(writeState({ ...folded, zen: false })).toBe('zknobs=closed')
    // Share and Copy link hold it
    expect(writeState(shareState(folded, 30, 240))).toBe('t=30&zen=1&zknobs=closed')
    // a value the page does not have is left out and named
    const dropped: string[] = []
    expect(readState({ zen: '1', zknobs: 'rail' }, dropped)).toEqual({ ...DEFAULT_STATE, zen: true })
    expect(dropped).toEqual(['zknobs=rail (not open or closed)'])
  })

  it('the cards shown (view) and the derived chip round-trip; a link without them keeps the defaults', () => {
    expect(DEFAULT_STATE.view).toBe('chosen')
    expect(DEFAULT_STATE.derived).toBe(false)
    for (const view of ['changed', 'all'] as const) {
      const v: ExploreState = { ...DEFAULT_STATE, view }
      expect(writeState(v)).toBe(`view=${view}`)
      expect(readState({ view })).toEqual(v)
    }
    expect(writeState({ ...DEFAULT_STATE, derived: true })).toBe('derived=1')
    expect(readState({ derived: '1' })).toEqual({ ...DEFAULT_STATE, derived: true })
    // the defaults are never written; a link that names them reads as the defaults
    expect(writeState({ ...DEFAULT_STATE, view: 'chosen', derived: false })).toBe('')
    expect(readState({ view: 'chosen' })).toEqual(DEFAULT_STATE)
    // a value the page does not have is left out and named
    const dropped: string[] = []
    expect(readState({ view: 'some', derived: 'yes' }, dropped)).toEqual(DEFAULT_STATE)
    expect(dropped).toEqual(['view=some (not chosen, changed or all)', 'derived=yes (not 1)'])
  })

  it('the shared link holds the time shown: at the end it is left out, else 6 significant digits', () => {
    const s: ExploreState = { ...DEFAULT_STATE, view: 'all', t: 30 }
    // while playing, the link's t is behind the playhead: the share takes the playhead's
    expect(shareState(s, 117.123456789, 240)).toEqual({ ...s, t: 117.123 })
    expect(shareState(s, 240, 240)).toEqual({ ...s, t: null })
    expect(shareState(s, 0, 240)).toEqual({ ...s, t: 0 })
    // no time known (the model not read yet): the link's own
    expect(shareState(s, null, null)).toEqual(s)
  })

  it('another model’s link leaves your change behind, and Changed with it (its cards would be of no change)', () => {
    const s: ExploreState = { ...DEFAULT_STATE, x: 'inhibit:K1:1', dd: true, view: 'changed', cp: true, entity: 'P1' }
    expect(leaveChange(s)).toEqual({ ...s, x: null, dd: false, view: 'chosen' })
    // All stays: it is of every node, not of your change
    expect(leaveChange({ ...s, view: 'all' })).toEqual({ ...s, x: null, dd: false, view: 'all' })
    expect(writeState(leaveChange(s))).toBe('entity=P1&cp=1')
  })

  it('log x and log y are in the link; log y is dropped on log2 fold change, which is already a log', () => {
    expect(writeState({ ...DEFAULT_STATE, lx: true, ly: true })).toBe('lx=1&ly=1')
    expect(readState({ lx: '1', ly: '1' })).toEqual({ ...DEFAULT_STATE, lx: true, ly: true })
    const dropped: string[] = []
    expect(readState({ ly: '1', scale: 'log2' }, dropped)).toEqual({ ...DEFAULT_STATE, scale: 'log2' })
    expect(dropped).toEqual(['ly=1 (log2 fold change is already on a log scale)'])
  })

  it('scale=log2 round-trips and fold change is left out of the link', () => {
    expect(DEFAULT_STATE.scale).toBe('fc')
    const log2: ExploreState = { ...DEFAULT_STATE, scale: 'log2' }
    expect(writeState(log2)).toBe('scale=log2')
    expect(readState({ scale: 'log2' })).toEqual(log2)
    // fold change is the default: never written, and read as the default when a link names it
    expect(writeState({ ...DEFAULT_STATE, scale: 'fc' })).toBe('')
    expect(readState({ scale: 'fc' })).toEqual(DEFAULT_STATE)
    // a scale the page does not have is left out and named; the default stands
    const dropped: string[] = []
    expect(readState({ scale: 'ln' }, dropped).scale).toBe('fc')
    expect(dropped).toEqual(['scale=ln (not fc or log2)'])
  })

  it('a tampered value is dropped and named; k is clamped to 1–20', () => {
    const dropped: string[] = []
    const s = readState({ style: 'living', net: 'maybe', t: '-3', cp: 'yes', sim: '99:everything', zen: '2', plots: 'open' }, dropped)
    expect(s).toEqual({ ...DEFAULT_STATE, sim: { k: 20, pool: 'model' } })
    expect(dropped).toEqual([
      'style=living (not cascade or sbgn)',
      'net=maybe (not open or closed)',
      't=-3 (not a time of 0 or more)',
      'cp=yes (not 1)',
      'sim=99:everything: k 99 is outside 1–20, so 20 is used; pool everything is not model, measured or both, so model is used',
      'zen=2 (not 1 or flow)',
    ])
    expect(readState({ sim: 'abc' }, (dropped.length = 0, dropped)).sim).toBeNull()
    expect(dropped).toEqual(['sim=abc (not k or k:pool)'])
    expect(readState({ sim: '0' }).sim).toEqual({ k: 1, pool: 'model' })
  })

  it('sim: the pool is model unless the link names another; model is left out of the link', () => {
    expect(readState({ sim: '5' }).sim).toEqual({ k: 5, pool: 'model' })
    expect(readState({ sim: '5:measured' }).sim).toEqual({ k: 5, pool: 'measured' })
    expect(readState({ sim: '5:both' }).sim).toEqual({ k: 5, pool: 'both' })
    expect(writeState({ ...DEFAULT_STATE, sim: { k: 5, pool: 'model' } })).toBe('sim=5')
    expect(writeState({ ...DEFAULT_STATE, sim: { k: 5, pool: 'both' } })).toBe('sim=5%3Aboth')
    expect(writeState({ ...DEFAULT_STATE, sim: { k: 7, pool: 'measured' } })).toBe('sim=7%3Ameasured')
  })

  it('dd round-trips and drops without a dose response', () => {
    const on: ExploreState = { ...DEFAULT_STATE, dd: true, x: '[["dose",["inhibit","K10001",0.8]]]' }
    expect(writeState(on)).toBe(`dd=1&x=${encodeURIComponent(on.x!)}`)
    expect(readState(Object.fromEntries(new URLSearchParams(writeState(on))))).toEqual(on)
    expect(readState({ dd: 'yes', x: on.x! }).dd).toBe(false)
    // no change at all: no dose response, so no Δ, and the link says why it was dropped
    const dropped: string[] = []
    expect(readState({ dd: '1' }, dropped).dd).toBe(false)
    expect(dropped).toEqual(['dd=1 (no dose response is on)'])
    // a change without a dose response (the page decodes the change): Δ is dropped from the view and its link
    expect(withDelta(on, false)).toEqual({ ...on, dd: false })
    expect(writeState(withDelta(on, false))).not.toContain('dd=')
    expect(withDelta(on, true)).toBe(on)
  })

  it('the band and the curves are never both closed: a link that closes both shows the curves', () => {
    const dropped: string[] = []
    expect(readState({ net: 'closed', plots: 'closed' }, dropped)).toMatchObject({ net: 'closed', plots: 'open' })
    expect(dropped).toEqual(['plots=closed (the band and the curves cannot both be closed, so the curves are shown)'])
  })
})

// ------------------------------------------------------------------ panels.ts
describe('panel sizes', () => {
  it("the transport's container query is at PANEL.transportWide (CSS cannot read the token)", () => {
    const css = readFileSync('src/lib/explore/Transport.svelte', 'utf8')
    expect([...css.matchAll(/@container \(width < (\d+)px\)/g)].map((m) => Number(m[1]))).toEqual([PANEL.transportWide])
  })
  it("clampSizes keeps the curves' minimum and the knobs' limits on small and large viewports", () => {
    // a large viewport: the band may grow to the room left after the curves' 240 px
    expect(clampSizes({ bandHeight: 2000, knobsWidth: 2000 }, { height: 900 })).toEqual({ bandHeight: 900 - PANEL.curvesMin, knobsWidth: PANEL.knobsMax })
    expect(clampSizes({ bandHeight: 10, knobsWidth: 10 }, { height: 900 })).toEqual({ bandHeight: PANEL.bandMin, knobsWidth: PANEL.knobsMin })
    expect(clampSizes(DEFAULT_SIZES, { height: 900 })).toEqual(DEFAULT_SIZES)
    // a small viewport: the curves keep their 240 px, before the band keeps its 160 px
    for (const height of [300, 360, 399, 400, 401, 560]) {
      const s = clampSizes({ bandHeight: 320, knobsWidth: 330 }, { height })
      expect(height - s.bandHeight, `curves at ${height}`).toBeGreaterThanOrEqual(PANEL.curvesMin)
      expect(s.bandHeight).toBeGreaterThanOrEqual(0)
      expect(s.knobsWidth).toBe(330)
    }
    expect(clampSizes({ bandHeight: 320, knobsWidth: 330 }, { height: 560 }).bandHeight).toBe(320)
    expect(clampSizes({ bandHeight: 320, knobsWidth: 330 }, { height: 401 }).bandHeight).toBe(161)
    expect(clampSizes({ bandHeight: 320, knobsWidth: 330 }, { height: 300 }).bandHeight).toBe(60)
    expect(clampSizes({ bandHeight: 320, knobsWidth: 330 }, { height: 100 }).bandHeight).toBe(0)
    // not a number: the default, clamped
    expect(clampSizes({ bandHeight: NaN, knobsWidth: Infinity }, { height: 900 })).toEqual(DEFAULT_SIZES)
  })

  it('sizes are kept in local storage, and a bad record reads as the defaults', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    expect(loadSizes(storage)).toEqual(DEFAULT_SIZES)
    saveSizes({ bandHeight: 410, knobsWidth: 300 }, storage)
    expect(loadSizes(storage)).toEqual({ bandHeight: 410, knobsWidth: 300 })
    store.set('atlas.panels', '{"bandHeight":"tall","knobsWidth":300}')
    expect(loadSizes(storage)).toEqual({ ...DEFAULT_SIZES, knobsWidth: 300 })
    store.set('atlas.panels', 'not json')
    expect(loadSizes(storage)).toEqual(DEFAULT_SIZES)
    expect(loadSizes(null)).toEqual(DEFAULT_SIZES)
    const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(loadSizes(throwing)).toEqual(DEFAULT_SIZES)
    expect(() => saveSizes(DEFAULT_SIZES, throwing)).not.toThrow()
  })

  it('hiding one of the band and the curves while the other is hidden opens the other', () => {
    expect(shownPanels({ net: 'closed', plots: 'open' }, 'plots', 'closed')).toEqual({ net: 'open', plots: 'closed' })
    expect(shownPanels({ net: 'open', plots: 'closed' }, 'net', 'closed')).toEqual({ net: 'closed', plots: 'open' })
    expect(shownPanels({ net: 'open', plots: 'open' }, 'plots', 'closed')).toEqual({ net: 'open', plots: 'closed' })
    expect(shownPanels({ net: 'closed', plots: 'open' }, 'net', 'open')).toEqual({ net: 'open', plots: 'open' })
  })
})

// ------------------------------------------------------------------ cards.ts
const none = { ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }
/** One kinase K1 with sites S_5 and T_9 of gene P1; a TF T1 (also a gene) that drives P1. */
const KNOBS: Knobs = {
  parameters: [],
  kinases: [{ id: 'K1', label: null, ...none }],
  genes: [{ id: 'P1', label: null, A: null }, { id: 'T1', label: null, A: null }],
  sites: [{ id: 'P1_S_5', gene: 'P1', label: 'S_5' }, { id: 'P1_T_9', gene: 'P1', label: 'T_9' }],
  edges: [
    { kind: 'kinase-site', from: 'K1', to: 'P1_S_5', param: 'w1', value: 1 },
    { kind: 'kinase-site', from: 'K1', to: 'P1_T_9', param: 'w2', value: 1 },
    { kind: 'tf-gene', from: 'T1', to: 'P1', param: 'w3', value: 1 },
  ],
  species: [
    { sbml_id: 'Kt_K1', kind: 'kinase', entity_id: null },
    { sbml_id: 'X_P1_S_5', kind: 'site', entity_id: 'P1-S-5-phospho' },
    { sbml_id: 'X_P1_T_9', kind: 'site', entity_id: 'P1-T-9-phospho' },
    { sbml_id: 'TFD_T1', kind: 'tf', entity_id: null },
    { sbml_id: 'R_P1', kind: 'mrna', entity_id: 'P1' },
    { sbml_id: 'R_T1', kind: 'mrna', entity_id: null },
    { sbml_id: 'Ptotal_P1', kind: 'protein', entity_id: 'P1' },
    { sbml_id: 'Ptotal_T1', kind: 'protein', entity_id: null },
  ],
  omitted: [], reaction_pairs: [], unpaired: [], t_end: 60, measured_times: [0, 30, 60], time_unit: 'min',
  solver: { atol: 1e-8, rtol: 1e-8, max_steps: null, from: {} },
}
const key = (layer: string, protein: string, psite: string | null, role = 'observed') => ({ layer, protein, psite, role })
const PARITY = {
  reproduces: true, atol: 1e-8, rtol: 1e-8, factor: 100,
  series: [
    { ...key('phospho', 'P1', 'S_5'), sbml_id: 'X_P1_S_5', scale: 'fold change over t = 0', n: 3, n_failed: 0, max_abs_diff: 0 },
    { ...key('phospho', 'P1', 'T_9'), sbml_id: 'X_P1_T_9', scale: 'fold change over t = 0', n: 3, n_failed: 0, max_abs_diff: 0 },
    { ...key('rna', 'P1', null), sbml_id: 'R_P1', scale: 'fold change over t = 0', n: 3, n_failed: 0, max_abs_diff: 0 },
    { ...key('protein', 'P1', null), sbml_id: 'Ptotal_P1', scale: 'as stored', n: 3, n_failed: 0, max_abs_diff: 0 },
  ],
} as unknown as Parity
const traj = (layer: string, protein: string, psite: string | null, entity: string | null, values: (number | null)[], unit = 'fold change'): Trajectory[] =>
  [0, 30, 60].map((t, i) => ({ run_id: 'r1', study_key: 'S1', entity_id: entity, protein, psite, layer, condition: null, time_min: t, value_pred: values[i], unit, scenario: 'fit', sample_id: 'best', role: 'observed' }))
const STORED: Trajectory[] = [
  ...traj('phospho', 'P1', 'S_5', 'P1-S-5-phospho', [1, 2, 4]),
  ...traj('phospho', 'P1', 'T_9', 'P1-T-9-phospho', [1, null, 0.5]),
  ...traj('rna', 'P1', null, 'P1', [1, 1.5, 2]),
  ...traj('protein', 'P1', null, 'P1', [3, 3, 3], 'invented unit'),
  // another sample and another scenario are not the fit
  ...traj('phospho', 'P1', 'S_5', 'P1-S-5-phospho', [9, 9, 9]).map((r) => ({ ...r, sample_id: 's2' })),
  ...traj('phospho', 'P1', 'S_5', 'P1-S-5-phospho', [8, 8, 8]).map((r) => ({ ...r, scenario: 'knockout' })),
]
const meas = (entity: string, kind: string, t: number, value: number | null, replicate = 'r1', unit = 'minutes'): Measurement => ({
  entity_id: entity, entity_kind: kind, study_key: 'S1', condition: null, replicate, time: t, time_unit: unit, value, value_type: 'log2_fc', baseline_time: 0,
  baseline_method: null, sigma: null, sigma_reason: null, error: null, error_type: null, n: null, uniprot_id: 'P1', gene: 'GENEA',
})
const MEASURED: Measurement[] = [
  meas('P1-S-5-phospho', 'ptm_site', 0, 0), meas('P1-S-5-phospho', 'ptm_site', 30, 1.1), meas('P1-S-5-phospho', 'ptm_site', 30, 0.9, 'r2'),
  meas('P1-S-5-phospho', 'ptm_site', 60, null), meas('P1-S-5-phospho', 'ptm_site', 60, 2, 'r1', 'hours'),
  meas('P1', 'transcript', 30, 0.5),
  // another study's value is not this run's
  { ...meas('P1-S-5-phospho', 'ptm_site', 30, 7), study_key: 'S2' },
]
const ENTITIES = [
  { entity_id: 'P1', entity_kind: 'protein', protein: 'P1', gene: 'GENEA', uniprot_id: 'P1' },
  { entity_id: 'P1-S-5-phospho', entity_kind: 'ptm_site', protein: 'P1', gene: 'GENEA', uniprot_id: 'P1', residue: 'S', position: 5, ptm: 'phospho' },
] as Entity[]
const sim = (values: Record<string, number[]>, times = [0, 30, 60]): SimResult => ({
  times: Float64Array.from(times), series: new Map(Object.entries(values).map(([k, v]) => [k, Float64Array.from(v)])), label: 'simulated by the atlas (sbmlsim-core 0.106.0)',
})
const graph = buildGraph(KNOBS)

describe('the curve cards', () => {
  it('the stored fit is a result by species: fit scenario, best sample, matched as parity matched it; a missing value stays missing', () => {
    const r = storedResult(STORED, PARITY, KNOBS)!
    expect([...r.times]).toEqual([0, 30, 60])
    expect([...r.series.get('X_P1_S_5')!]).toEqual([1, 2, 4])
    expect([...r.series.get('X_P1_T_9')!]).toEqual([1, NaN, 0.5])
    expect([...r.series.keys()].sort()).toEqual(['Ptotal_P1', 'R_P1', 'X_P1_S_5', 'X_P1_T_9'])
    expect(storedResult([], PARITY, KNOBS)).toBeNull()
  })

  it("the model's entities: genes with their sites, mRNA and protein (and TF activity), kinases on their own; names and accessions only from the export", () => {
    const list = modelEntities(graph, KNOBS, ENTITIES)
    expect(list.map((e) => [e.key, e.name, e.kind, e.accession, e.nodes])).toEqual([
      ['P1', 'GENEA', 'gene', 'P1', ['site:P1_S_5', 'site:P1_T_9', 'mrna:P1', 'protein:P1']],
      ['T1', 'T1', 'gene', null, ['tf:T1', 'mrna:T1', 'protein:T1']],
      ['K1', 'K1', 'kinase', null, ['kinase:K1']],
    ])
    expect(list[1].tf).toBe(true)
    // a site's id opens its gene with the site first; an unknown id opens the first entity and says so
    expect(resolveEntity(list, 'P1-T-9-phospho')).toEqual({ entity: list[0], focus: 'site:P1_T_9', notice: null })
    expect(resolveEntity(list, 'K1')).toEqual({ entity: list[2], focus: null, notice: null })
    expect(resolveEntity(list, null)).toEqual({ entity: list[0], focus: null, notice: null })
    expect(resolveEntity(list, 'NOPE')).toEqual({ entity: list[0], focus: null, notice: 'entity=NOPE is not in this model, so GENEA is shown' })
    expect(resolveEntity([], 'x').entity).toBeNull()
  })

  it('chosen, changed and all choose the cards', () => {
    const list = modelEntities(graph, KNOBS, ENTITIES)
    const tol = { atol: 1e-8, rtol: 1e-8, factor: 100 }
    const fitted = sim({ Kt_K1: [1, 1, 1], X_P1_S_5: [2, 4, 8], X_P1_T_9: [2, 2, 2], R_P1: [1, 1, 1] })
    const changed = sim({ Kt_K1: [1, 0.5, 0.5], X_P1_S_5: [2, 4, 8], X_P1_T_9: [2, 2, 2.1], R_P1: [1, 1, 1] })
    const keys = (v: 'chosen' | 'changed' | 'all', focus: string | null = null) => cardNodes(v, list[0], focus, graph, fitted, changed, tol).map((n) => n.key)
    expect(keys('chosen')).toEqual(['site:P1_S_5', 'site:P1_T_9', 'mrna:P1', 'protein:P1'])
    expect(keys('chosen', 'site:P1_T_9')).toEqual(['site:P1_T_9', 'site:P1_S_5', 'mrna:P1', 'protein:P1'])
    expect(keys('changed')).toEqual(['kinase:K1', 'site:P1_T_9'])
    expect(keys('all')).toEqual(graph.nodes.map((n) => n.key))
    expect(cardNodes('changed', list[0], null, graph, fitted, null, tol)).toEqual([])
  })

  const ctx = (o: Partial<CardContext> = {}): CardContext => ({
    knobs: KNOBS, parity: PARITY, graph, entities: ENTITIES, studyKey: 'S1', measured: MEASURED,
    fitted: sim({ Kt_K1: [1, 1, 1], X_P1_S_5: [0.5, 1, 2], X_P1_T_9: [2, 2, 1], R_P1: [4, 6, 8], Ptotal_P1: [3, 3, 3] }),
    fittedFrom: 'simulated', changed: null, units: { Ptotal_P1: 'invented unit' }, doseRow: 'K1 inhibited', ...o,
  })
  const node = (k: string) => graph.nodes.find((n) => n.key === k)!

  it('a measured site on log2 fold change: measured as stored, the model lines on its scale (fold change over t = 0, then log2, computed by the atlas)', () => {
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }) }))
    expect(c.title).toBe('S5 phospho')
    expect(c.long).toBe('GENEA S5 phospho')
    // replicates kept apart; the null and the value in hours are left out and counted; another study's is not this run's
    expect(c.measured).toEqual([{ t: 0, y: 0, replicate: 'r1', condition: null }, { t: 30, y: 1.1, replicate: 'r1', condition: null }, { t: 30, y: 0.9, replicate: 'r2', condition: null }])
    expect(c.measuredLeftOut).toEqual([{ reason: 'the measured value is null (missing)', count: 1 }, { reason: 'the measured time unit is hours, not minutes', count: 1 }])
    expect(c.scale).toBe('log2 fold change')
    expect(c.note).toBe('model lines: log2 of their fold change over t = 0 (computed by the atlas)')
    // as fitted 0.5, 1, 2 over its value at t = 0 → 1, 2, 4 → log2 → 0, 1, 2
    expect(c.fitted).toEqual([{ t: 0, y: 0 }, { t: 30, y: 1 }, { t: 60, y: 2 }])
    expect(c.changed).toEqual([{ t: 0, y: 0 }, { t: 30, y: 0 }, { t: 60, y: 3 }])
    expect(c.labels).toEqual({ measured: 'measured', fitted: 'as fitted, simulated by the atlas (sbmlsim-core 0.106.0)', changed: 'your change, simulated by the atlas (sbmlsim-core 0.106.0)', derived: 'derived (ptmcurve)', doses: null })
  })

  it('your change on the similarity index’s scale (its stored unit, a fold change over t = 0), whatever the page’s scale', () => {
    for (const scale of ['fc', 'log2'] as const) {
      const c = cardCurves(node('site:P1_S_5'), ctx({ scale, units: { X_P1_S_5: 'fold change' }, changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }) }))
      expect(c.changedStored, scale).toEqual({ unit: 'fold change', times: Float64Array.from([0, 30, 60]), values: Float64Array.from([1, 1, 8]) })
    }
    // no change: none; a stored unit the run does not state is said so, as the gather names it
    expect(cardCurves(node('site:P1_S_5'), ctx()).changedStored).toBeNull()
    expect(cardCurves(node('site:P1_S_5'), ctx({ changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }) })).changedStored).toMatchObject({ unit: 'unit not stated' })
    // no fold change, or the model's own amounts: why, in words
    expect(cardCurves(node('site:P1_S_5'), ctx({ changed: sim({ X_P1_S_5: [0, 0.5, 4] }) })).changedStored).toEqual({ why: 'your change has no fold change: its amount at the baseline time t = 0 is 0' })
    expect(cardCurves(node('kinase:K1'), ctx({ changed: sim({ Kt_K1: [1, 0.5, 0.5] }) })).changedStored).toEqual({ why: 'your change is in the model’s own amounts (parity.json compared no stored curve of this species), on no scale of the similarity index' })
  })

  it('a value of 0 or less has no log2: a gap, never a number', () => {
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [1, 0, NaN] }) }))
    expect(c.changed).toEqual([{ t: 0, y: 0 }, { t: 30, y: null }, { t: 60, y: null }])
  })

  it('no measured value: the model scale in words; a species parity left as stored stays as simulated; one with no parity series is in the model’s own amounts', () => {
    const t9 = cardCurves(node('site:P1_T_9'), ctx())
    expect(t9.measured).toEqual([])
    expect(t9.scale).toBe('fold change over t = 0')
    expect(t9.note).toBeNull()
    expect(t9.fitted).toEqual([{ t: 0, y: 1 }, { t: 30, y: 1 }, { t: 60, y: 0.5 }])
    const protein = cardCurves(node('protein:P1'), ctx())
    expect(protein.scale).toBe('invented unit, as stored')
    expect(protein.fitted!.map((p) => p.y)).toEqual([3, 3, 3])
    const kinase = cardCurves(node('kinase:K1'), ctx())
    expect(kinase.title).toBe('Kinase activity')
    expect(kinase.scale).toBe("the model's own amounts, as simulated")
    expect(kinase.fitted!.map((p) => p.y)).toEqual([1, 1, 1])
    // a node the model has no species for has no curve
    const tf = cardCurves(node('protein:T1'), ctx())
    expect(tf.fitted).toBeNull()
    expect(tf.empty).toBe('The model has no value for this node.')
  })

  it('unavailable: as fitted is the stored fit, as stored, and named so', () => {
    const stored = storedResult(STORED, PARITY, KNOBS)!
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', fitted: stored, fittedFrom: 'stored' }))
    expect(c.labels.fitted).toBe('as fitted, stored trajectories')
    // stored values are on parity's scale already: 1, 2, 4 → log2 → 0, 1, 2
    expect(c.fitted).toEqual([{ t: 0, y: 0 }, { t: 30, y: 1 }, { t: 60, y: 2 }])
    const k = cardCurves(node('kinase:K1'), ctx({ fitted: stored, fittedFrom: 'stored' }))
    expect(k.fitted).toBeNull()
    expect(k.empty).toBe('The run stores no curve for this node, and the model does not run here.')
  })

  it('unavailable without parity.json: the stored curves are in their stored unit, as stored, never "as simulated"', () => {
    const stored = storedResult(STORED, null, KNOBS)!
    expect([...stored.series.get('X_P1_S_5')!]).toEqual([1, 2, 4])
    const units = { X_P1_S_5: 'fold change', X_P1_T_9: 'fold change' }
    const t9 = cardCurves(node('site:P1_T_9'), ctx({ parity: null, fitted: stored, fittedFrom: 'stored', units }))
    expect(t9.scale).toBe('fold change, as stored')
    expect(t9.fitted!.map((p) => p.y)).toEqual([1, null, 0.5])
    // with measured values: the stored fold change on their log2 scale
    const s5 = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', parity: null, fitted: stored, fittedFrom: 'stored', units }))
    expect(s5.scale).toBe('log2 fold change')
    expect(s5.fitted!.map((p) => p.y)).toEqual([0, 1, 2])
  })

  it("a model amount at or below the solver's tolerance has no log2: the line breaks there and the card names the interval", () => {
    // your change falls to 1e-12 (an invented knockout): its log2 would be about -39, the solver's noise
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 1e-12, 1e-12] }) }))
    expect(c.changed).toEqual([{ t: 0, y: 0 }, { t: 30, y: null }, { t: 60, y: null }])
    expect(c.below).toEqual({ fitted: [], changed: [{ from: 30, to: 60, end: true }] })
    expect(c.atol).toBe(1e-8)
    expect(c.floorNotes).toEqual(["your change is at or below the solver's tolerance (atol 1e-8) from t ≈ 30 min on: no log2 drawn there"])
    // as fitted the same way, when it happens; one sample is "at", not "from"
    const f = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', fitted: sim({ X_P1_S_5: [0.5, 1, 5e-9] }) }))
    expect(f.fitted).toEqual([{ t: 0, y: 0 }, { t: 30, y: 1 }, { t: 60, y: null }])
    expect(f.floorNotes).toEqual(["as fitted is at or below the solver's tolerance (atol 1e-8) at t ≈ 60 min: no log2 drawn there"])
    // an amount that recovers (a windowed inhibition): only the low interval(s), never "from the first low sample on"
    const times = [0, 15, 30, 45, 60]
    const w = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', fitted: sim({ X_P1_S_5: [0.5, 0.5, 1, 1, 1] }, times), changed: sim({ X_P1_S_5: [0.5, 1e-12, 1e-12, 2, 1e-9] }, times) }))
    expect(w.below.changed).toEqual([{ from: 15, to: 30, end: false }, { from: 60, to: 60, end: true }])
    expect(w.changed!.map((p) => p.y)).toEqual([0, null, null, 2, null])
    expect(w.floorNotes).toEqual(["your change is at or below the solver's tolerance (atol 1e-8) from t ≈ 15 to 30 min and at t ≈ 60 min: no log2 drawn there"])
    // on fold change (no log2) a small amount is drawn as it is
    const t9 = cardCurves(node('site:P1_T_9'), ctx({ changed: sim({ X_P1_T_9: [2, 1e-12, 1e-12] }) }))
    expect(t9.changed!.map((p) => p.y)).toEqual([1, 5e-13, 5e-13])
    expect(t9.floorNotes).toEqual([])
    expect(t9.below).toEqual({ fitted: [], changed: [] })
    // the CSV: the cells are empty there and the column's name says where
    const lines = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')
    expect(lines[1]).toContain(`"GENEA S5 phospho · your change, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas · empty from t ≈ 30 min on: at or below the solver's tolerance (atol 1e-8)"`)
    expect(lines.slice(2).map((l) => l.split(',').at(-1))).toEqual(['0', '', ''])
    const wl = curvesCsv([w], { timeUnit: 'min', header: [] }).trimEnd().split('\n')
    expect(wl[1]).toContain("your change, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas · empty from t ≈ 15 to 30 min and at t ≈ 60 min: at or below the solver's tolerance (atol 1e-8)")
  })

  it('a baseline amount of 0, or at or below atol, gives that line no fold change, and the card and the CSV say so', () => {
    for (const [b, why] of [[0, 'its amount at the baseline time t = 0 is 0'], [5e-9, "its amount at the baseline time t = 0 is at or below the solver's tolerance (atol 1e-8)"], [-1e-9, "its amount at the baseline time t = 0 is at or below the solver's tolerance (atol 1e-8)"]] as const) {
      const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [b, 1, 2] }) }))
      expect(c.changed, String(b)).toEqual([{ t: 0, y: null }, { t: 30, y: null }, { t: 60, y: null }])
      expect(c.noFold).toEqual({ fitted: null, changed: why })
      expect(c.foldNotes).toEqual([`your change has no fold change: ${why}`])
      // the log2 note of the card stays (it is not overwritten), and no interval is claimed for a line without values
      expect(c.note).toBe('model lines: log2 of their fold change over t = 0 (computed by the atlas)')
      expect(c.floorNotes).toEqual([])
      const header = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]
      expect(header).toContain(`"GENEA S5 phospho · your change, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas · empty: no fold change (${why})"`)
    }
    // the same for as fitted, on the model's own scale too
    const t9 = cardCurves(node('site:P1_T_9'), ctx({ fitted: sim({ X_P1_T_9: [0, 1, 2] }) }))
    expect(t9.fitted!.map((p) => p.y)).toEqual([null, null, null])
    expect(t9.foldNotes).toEqual(['as fitted has no fold change: its amount at the baseline time t = 0 is 0'])
    // with the dose response on, one baseline: as fitted and every dose line share it, so the note is said once
    const zeroAt0 = sim({ X_P1_S_5: [0, 1, 2] })
    const dosed = cardCurves(node('site:P1_S_5'), ctx({
      scale: 'log2', fitted: zeroAt0, changed: sim({ X_P1_S_5: [0, 3, 4] }),
      doses: [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0, 1 - fraction, 2 - fraction] }) })),
    }))
    expect(dosed.foldNotes).toEqual([
      'as fitted and every dose line have no fold change: their amount at the baseline time t = 0 is 0',
      'your change has no fold change: its amount at the baseline time t = 0 is 0',
    ])
    // the CSV still names it in each column
    const cols = curvesCsv([dosed], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]
    for (const p of [25, 50, 75, 100]) expect(cols).toContain(`K1 inhibited, dose ${p} %, alone on the model as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas · empty: no fold change (its amount at the baseline time t = 0 is 0)`)
  })

  it('a dose line whose baseline amount is 0 or at or below atol has no fold change, and the card and the CSV say so', () => {
    // never an empty line without a note: a dose of 100 % that takes the baseline amount to 0 (invented)
    // (their own t = 0 values differ from as fitted's, so their notes are their own)
    const doses = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [fraction === 1 ? 0 : fraction === 0.75 ? 5e-9 : 0.5, 1, 2] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }), doses }))
    const zero = 'its amount at the baseline time t = 0 is 0'
    const low = "its amount at the baseline time t = 0 is at or below the solver's tolerance (atol 1e-8)"
    expect(c.doses!.map((d) => d.noFold)).toEqual([null, null, low, zero])
    expect(c.doses![3].pts.map((p) => p.y)).toEqual([null, null, null])
    expect(c.doses![3].below).toEqual([])
    expect(c.foldNotes).toEqual([`K1 inhibited, dose 75 % has no fold change: ${low}`, `K1 inhibited, dose 100 % has no fold change: ${zero}`])
    expect(c.floorNotes).toEqual([])
    const header = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]
    expect(header).toContain(`"GENEA S5 phospho · K1 inhibited, dose 100 %, alone on the model as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas · empty: no fold change (${zero})"`)
    expect(header).toContain(`"GENEA S5 phospho · K1 inhibited, dose 75 %, alone on the model as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas · empty: no fold change (${low})"`)
    // the lines that have a fold change keep their column as it was
    expect(header).toContain('"GENEA S5 phospho · K1 inhibited, dose 50 %, alone on the model as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas"')
  })

  it('a measured value that is not finite is counted with its own reason, as the distances count it', () => {
    const c = cardCurves(node('site:P1_S_5'), ctx({ measured: [meas('P1-S-5-phospho', 'ptm_site', 0, 0), meas('P1-S-5-phospho', 'ptm_site', 30, Number.NaN), meas('P1-S-5-phospho', 'ptm_site', 30, Infinity, 'r2'), meas('P1-S-5-phospho', 'ptm_site', 60, null)] }))
    expect(c.measuredLeftOut).toEqual([{ reason: 'the measured value is not finite', count: 2 }, { reason: 'the measured value is null (missing)', count: 1 }])
    expect(c.entityKind).toBe('ptm_site')
  })

  it('the Δ view draws only the dose lines, as fitted at zero, in dose order', () => {
    // as fitted 0.5 → 1 → 2; each dose lower than the one before, so Δ stacks from top to bottom as the dose grows
    const doses = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 - fraction * 0.4, 2 - fraction] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }), doses, delta: true }))
    expect(c.deltas!.map((d) => d.pct)).toEqual([25, 50, 75, 100])
    // on log2 fold change, the difference of the log2 values: log2(dose / as fitted) at each time
    for (const [i, f] of [0.25, 0.5, 0.75, 1].entries()) {
      expect(c.deltas![i].pts.map((p) => p.t)).toEqual([0, 30, 60])
      expect(c.deltas![i].pts[0].y).toBe(0)
      expect(c.deltas![i].pts[1].y).toBeCloseTo(Math.log2((1 - f * 0.4) / 1), 12)
      expect(c.deltas![i].pts[2].y).toBeCloseTo(Math.log2((2 - f) / 2), 12)
    }
    for (let i = 1; i < 4; i++) expect(c.deltas![i].pts[2].y!).toBeLessThan(c.deltas![i - 1].pts[2].y!)
    // the axis, the line on the card and the CSV say so, in words; the dose lines themselves are kept
    expect(c.deltaAxis).toBe('Δ log2 fold change from as fitted (computed by the atlas)')
    expect(c.deltaNote).toBe('Δ view: only the dose response is drawn, as change from as fitted; your change, measured values and change points are not shown')
    expect(c.doses!.map((d) => d.pct)).toEqual([25, 50, 75, 100])
    const header = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]
    for (const p of [25, 50, 75, 100]) expect(header).toContain(`${c.long} · K1 inhibited, dose ${p} %, alone on the model as fitted, Δ log2 fold change from as fitted (computed by the atlas)`)
    // the line on the card in the Δ view: what is not drawn, then the notes of the lines drawn (as fitted and the doses)
    expect(c.deltaNotes).toEqual([c.deltaNote, 'model lines: log2 of their fold change over t = 0 (computed by the atlas)'])
    // off: no Δ
    const off = cardCurves(node('site:P1_S_5'), ctx({ changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }), doses }))
    expect([off.deltas, off.deltaAxis, off.deltaNote, off.deltaStill, off.deltaNotes]).toEqual([null, null, null, null, null])
    // on, without a dose response: nothing to draw as Δ
    expect(cardCurves(node('site:P1_S_5'), ctx({ delta: true })).deltas).toBeNull()
  })

  it('the Δ view says when no dose moves a curve beyond the engine’s tolerance', () => {
    const tol = { atol: 1e-9, rtol: 1e-6, factor: 10 }
    // every dose within 1e-7 of as fitted (0.5, 1, 2): solver noise, not a dose response
    const still = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 + 1e-7 * fraction, 2 - 1e-7] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', doses: still, delta: true, tol }))
    expect(c.deltaStill).toBe('no dose moves this curve beyond the engine’s tolerance (atol 1e-9, rtol 0.000001, factor 10)')
    // the values themselves are kept (never set to zero)
    expect(c.deltas![3].pts[1].y).toBeCloseTo(Math.log2(1 + 1e-7), 15)
    expect(c.deltas![3].pts[1].y).not.toBe(0)
    // one dose that moves it: no such line
    const moved = [...still.slice(0, 3), { fraction: 1, result: sim({ X_P1_S_5: [0.5, 0.8, 1.5] }) }]
    expect(cardCurves(node('site:P1_S_5'), ctx({ doses: moved, delta: true, tol })).deltaStill).toBeNull()
    // no tolerance to judge by: no such line
    expect(cardCurves(node('site:P1_S_5'), ctx({ doses: still, delta: true })).deltaStill).toBeNull()
  })

  it('a missing value on either side is a gap in Δ', () => {
    const fitted = [{ t: 0, y: 0 }, { t: 30, y: null }, { t: 60, y: 1 }, { t: 90, y: 2 }]
    const dose = { label: 'your change, dose 50 %', pct: 50, pts: [{ t: 0, y: 0 }, { t: 30, y: 0.5 }, { t: 60, y: null }, { t: 90, y: 2 }], below: [], atFloor: [], noLog: [], noFold: null }
    expect(deltaLines(fitted, [dose])[0].pts).toEqual([{ t: 0, y: 0 }, { t: 30, y: null }, { t: 60, y: null }, { t: 90, y: 0 }])
    // a time as fitted does not have, or a value that is not finite: a gap, never zero
    expect(deltaLines([{ t: 0, y: 1 }], [{ ...dose, pts: [{ t: 0, y: Infinity }, { t: 5, y: 1 }] }])[0].pts).toEqual([{ t: 0, y: null }, { t: 5, y: null }])
    expect(deltaLines(null, [dose])[0].pts.every((p) => p.y === null)).toBe(true)
  })

  it('Δ on fold change is FC_dose − FC_fitted', () => {
    // on a card whose lines are fold changes: the difference of the fold changes, at each time
    const fitted = [{ t: 0, y: 1 }, { t: 30, y: 2 }, { t: 60, y: 4 }]
    const dose = (pct: number, ys: number[]) => ({ label: `your change, dose ${pct} %`, pct, pts: ys.map((y, i) => ({ t: fitted[i].t, y })), below: [], atFloor: [], noLog: [], noFold: null })
    const d = deltaLines(fitted, [dose(25, [1, 1.75, 3.5]), dose(100, [1, 1, 1.5])])
    expect(d.map((x) => x.pts.map((p) => p.y))).toEqual([[0, -0.25, -0.5], [0, -1, -2.5]])
    // on log2 fold change the same arithmetic is the difference of the log2 values
    const log = deltaLines(fitted.map((p) => ({ t: p.t, y: Math.log2(p.y) })), [dose(100, [1, 1, 1.5].map(Math.log2))])
    expect(log[0].pts.map((p) => p.y)).toEqual([0, Math.log2(1) - Math.log2(2), Math.log2(1.5) - Math.log2(4)])
  })

  it('the dose fan draws no 0 % line and says why', () => {
    // dose 0 % is the model as fitted: not drawn, not a CSV column; the legend says so
    const doses = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 - fraction, 2 - fraction] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }), doses }))
    expect(c.doses!.map((d) => d.pct)).toEqual([25, 50, 75, 100])
    expect(c.labels.doses).toBe('dose response of K1 inhibited alone on the model as fitted')
    expect(c.doseNote).toBe('dose 0 % is the model as fitted')
    const header = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]
    expect(header).not.toContain('dose 0 %')
    expect(header).toContain('K1 inhibited, dose 25 %, alone on the model as fitted, simulated by the atlas')
    expect(cardCurves(node('site:P1_S_5'), ctx()).doseNote).toBeNull()
  })

  it('the dose response: four dotted lines on the card’s scale, each named in words, and one CSV column each', () => {
    const doses = [0.25, 0.5, 0.75, 1].map((fraction, i) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 - i * 0.1, 2 - i * 0.3] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }), doses }))
    // each named by its row, not "your change": the doses are that row alone on the model as fitted
    expect(c.doses!.map((d) => [d.label, d.pct])).toEqual([25, 50, 75, 100].map((p) => [`K1 inhibited, dose ${p} %`, p]))
    // on the measured scale, as your change is: over the value at t = 0, then log2
    expect(c.doses![0].pts).toEqual([{ t: 0, y: 0 }, { t: 30, y: 1 }, { t: 60, y: 2 }])
    expect(c.doses![3].pts.map((p) => p.y)).toEqual([0, Math.log2(0.7 / 0.5), Math.log2(1.1 / 0.5)])
    const header = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]
    for (const p of [25, 50, 75, 100]) expect(header).toContain(`"GENEA S5 phospho · K1 inhibited, dose ${p} %, alone on the model as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · log2 of fold change over t = 0, computed by the atlas"`)
    expect(cardCurves(node('site:P1_S_5'), ctx()).doses).toBeNull()
    // a dose line at or below the solver's tolerance has no log2 there, and the card says so as for your change
    const low = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 0.5, 4] }), doses: [...doses.slice(0, 3), { fraction: 1, result: sim({ X_P1_S_5: [0.5, 0.2, 1e-12] }) }] }))
    expect(low.doses![3].pts.map((p) => p.y)).toEqual([0, Math.log2(0.4), null])
    expect(low.doses![3].below).toEqual([{ from: 60, to: 60, end: true }])
    expect(low.floorNotes).toEqual(["K1 inhibited, dose 100 % is at or below the solver's tolerance (atol 1e-8) at t ≈ 60 min: no log2 drawn there"])
  })

  it("the solver's atol is parity.json's setting the engine runs with, else knobs.json's", () => {
    expect(solverAtol({ ...PARITY, settings: { absolute_tolerance: { scalar: 1e-6 } } } as unknown as Parity, KNOBS)).toBe(1e-6)
    expect(solverAtol({ ...PARITY, settings: { absolute_tolerance: 2e-7 } } as unknown as Parity, KNOBS)).toBe(2e-7)
    expect(solverAtol(PARITY, KNOBS)).toBe(1e-8)
    expect(solverAtol(null, { ...KNOBS, solver: { ...KNOBS.solver, atol: null } })).toBeNull()
  })

  it('a card says when a value of the stored trajectories is in what it draws (the stored fit, or a stored unit)', () => {
    // a fold change over t = 0 simulated: none; a line in the stored unit ("invented unit, as stored"): the unit is theirs
    expect(cardCurves(node('site:P1_S_5'), ctx()).trajectories).toBe(false)
    expect(cardCurves(node('protein:P1'), ctx()).lineScale).toBe('invented unit, as stored')
    expect(cardCurves(node('protein:P1'), ctx()).trajectories).toBe(true)
    // the stored fit drawn: theirs
    expect(cardCurves(node('site:P1_S_5'), ctx({ fittedFrom: 'stored', fitted: storedResult(STORED, PARITY, KNOBS) })).trajectories).toBe(true)
  })

  it('the CSV: one column per curve named as the legend names it with its scale, times in the run’s unit, an empty cell for missing', () => {
    const a = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 0, 4] }) }))
    const b = cardCurves(node('site:P1_T_9'), ctx())
    const derived = { ...b, derived: [{ t: 15, y: 0.25 }, { t: 45, y: null }] }
    const text = curvesCsv([a, derived], { timeUnit: 'min', header: ['chronosptm atlas export: curves', 'INVENTED DATA'] })
    const lines = text.trimEnd().split('\n')
    expect(lines.slice(0, 3)).toEqual(['# chronosptm atlas export: curves', '# INVENTED DATA', '# empty field = no value at this time (missing, or not sampled); never zero'])
    // a name with a comma is quoted
    const fields = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"|([^,]*)/g)].filter((m, i, all) => m.index !== all[i - 1]?.index || i === 0).map((m) => m[1] ?? m[2])
    expect(lines[3]).toContain('"GENEA S5 phospho · measured, replicate r1 · log2 fold change"')
    // each column says its scale; a model line the atlas put on the measured scale says the atlas computed it
    const log2 = 'log2 of fold change over t = 0, computed by the atlas'
    expect(fields(lines[3]).filter((f) => f !== '')).toEqual([
      'time (min)',
      'GENEA S5 phospho · measured, replicate r1 · log2 fold change', 'GENEA S5 phospho · measured, replicate r2 · log2 fold change',
      `GENEA S5 phospho · as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · ${log2}`,
      `GENEA S5 phospho · your change, simulated by the atlas (sbmlsim-core 0.106.0) · ${log2} · empty at t ≈ 30 min: at or below the solver's tolerance (atol 1e-8)`,
      'GENEA T9 phospho · as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · fold change over t = 0', 'GENEA T9 phospho · derived (ptmcurve) · fold change over t = 0',
    ])
    expect(lines.slice(4)).toEqual([
      '0,0,,0,0,1,',
      '15,,,,,,0.25',
      '30,1.1,0.9,1,,1,',
      '45,,,,,,',
      '60,,,2,3,0.5,',
    ])
  })
})

describe('the files and kinds a CSV of the cards names', () => {
  const card = (o: Partial<CardCurves>): CardCurves => ({ measured: [], fitted: null, changed: null, derived: null, doses: null, computed: [], trajectories: false, ...o }) as unknown as CardCurves
  const base = { fittedFrom: 'simulated' as const, changed: false, engine: 'runs/r/engine', simulates: true, similar: false, changePoints: false }
  const pt = { t: 0, y: 1 }
  it('only the files whose values are in it', () => {
    // a model line alone, simulated: no measurements, no stored trajectories, no derived curves
    expect(csvSources([card({ fitted: [pt] })], base).files).toEqual(['runs/runs.json', 'export/entities.parquet', 'runs/r/engine/knobs.json', 'runs/r/engine/parity.json', 'runs/r/engine/model.wasm', 'runs/r/engine/model.json'])
    // measured values drawn; a line in a stored unit (the stored trajectories); a derived curve drawn
    const all = csvSources([card({ fitted: [pt], measured: [{ ...pt, replicate: 'r1', condition: null }], trajectories: true }), card({ derived: [pt] })], base)
    expect(all.files).toEqual(['runs/runs.json', 'export/entities.parquet', 'export/measurements.parquet', 'runs/trajectories.parquet', 'runs/r/engine/knobs.json', 'runs/r/engine/parity.json', 'runs/r/engine/model.wasm', 'runs/r/engine/model.json', 'derived/curves.parquet', 'derived/sources.json'])
    expect(all.kinds).toEqual(['measured', 'model, simulated by the atlas (sbmlsim-core 0.106.0)', 'derived (ptmcurve)'])
    // the derived chip on with no derived curve drawn names neither file; a stored fit names the trajectories
    const stored = csvSources([card({ fitted: [pt], trajectories: true })], { ...base, fittedFrom: 'stored', simulates: false, changed: false })
    expect(stored.files).toEqual(['runs/runs.json', 'export/entities.parquet', 'runs/trajectories.parquet', 'runs/r/engine/knobs.json', 'runs/r/engine/parity.json'])
    expect(stored.kinds).toEqual(['model (stored trajectories)'])
    expect(csvSources([card({ fitted: [pt], changed: [pt], computed: ['log2 of the model lines'] })], { ...base, changed: true }).kinds).toEqual([
      'model, simulated by the atlas (sbmlsim-core 0.106.0)', 'your change, simulated by the atlas (sbmlsim-core 0.106.0)', 'computed by the atlas (log2 of the model lines)',
    ])
  })
  it('says what is drawn on the cards and not in it', () => {
    expect(csvSources([card({ fitted: [pt] })], base).notInFile).toBeNull()
    expect(csvSources([card({ fitted: [pt] })], { ...base, similar: true }).notInFile).toBe('not in this file: the similar curves (Similar: top k) drawn on the cards')
    expect(csvSources([card({ fitted: [pt] })], { ...base, similar: true, changePoints: true }).notInFile).toBe('not in this file: the similar curves (Similar: top k) and the change points (computed by the atlas, cpdust) drawn on the cards')
  })
})

describe('measured values of two conditions', () => {
  // conditions A and B share replicate r1 and the time 30 (the spec says nothing of conditions: each is shown, named)
  const two = [
    { ...meas('P1-S-5-phospho', 'ptm_site', 0, 0), condition: 'A' }, { ...meas('P1-S-5-phospho', 'ptm_site', 30, 1.1), condition: 'A' },
    { ...meas('P1-S-5-phospho', 'ptm_site', 0, 0), condition: 'B' }, { ...meas('P1-S-5-phospho', 'ptm_site', 30, 0.4), condition: 'B' },
    // a second value of B's r1 at 30: its own column, never merged into the first
    { ...meas('P1-S-5-phospho', 'ptm_site', 30, 0.6), condition: 'B' },
  ]
  const c = cardCurves(graph.nodes.find((n) => n.key === 'site:P1_S_5')!, {
    knobs: KNOBS, parity: PARITY, graph, entities: ENTITIES, studyKey: 'S1', measured: two, scale: 'log2',
    fitted: sim({ Kt_K1: [1, 1, 1], X_P1_S_5: [0.5, 1, 2], X_P1_T_9: [2, 2, 1], R_P1: [4, 6, 8], Ptotal_P1: [3, 3, 3] }),
    fittedFrom: 'simulated', changed: null, units: { Ptotal_P1: 'invented unit' }, doseRow: 'K1 inhibited',
  })
  it('each point carries its condition; its words name the condition and the replicate', () => {
    expect(c.measured).toEqual([
      { t: 0, y: 0, replicate: 'r1', condition: 'A' }, { t: 30, y: 1.1, replicate: 'r1', condition: 'A' },
      { t: 0, y: 0, replicate: 'r1', condition: 'B' }, { t: 30, y: 0.4, replicate: 'r1', condition: 'B' }, { t: 30, y: 0.6, replicate: 'r1', condition: 'B' },
    ])
    expect(sampleWords(c.measured[1])).toBe('condition A, replicate r1')
    expect(sampleWords({ condition: null, replicate: 'r2' })).toBe('replicate r2')
    expect(sampleWords({ condition: 'A', replicate: null })).toBe('condition A')
    expect(sampleWords({ condition: null, replicate: null })).toBe('')
    expect(c.measuredSeries.map((m) => [m.condition, m.replicate, m.times, m.values])).toEqual([['A', 'r1', [0, 30], [0, 1.1]], ['B', 'r1', [0, 30, 30], [0, 0.4, 0.6]]])
  })
  it('the band’s hover card: the values at the measured time nearest t, as the card draws them, each named', () => {
    const ctx = { knobs: KNOBS, parity: PARITY, graph, entities: ENTITIES, studyKey: 'S1', measured: two, fitted: null, fittedFrom: 'simulated' as const, changed: null, units: {} }
    const site = graph.nodes.find((n) => n.key === 'site:P1_S_5')!
    // on log2 fold change, as stored (log2_fc): the card's label, plain
    const log2 = nodeMeasured(site, { ...ctx, scale: 'log2' })
    expect(nearestMeasured(log2, 20)).toEqual({ t: 30, label: 'measured', points: [{ value: 1.1, of: 'condition A, replicate r1' }, { value: 0.4, of: 'condition B, replicate r1' }, { value: 0.6, of: 'condition B, replicate r1' }] })
    expect(nearestMeasured(log2, 10)).toEqual({ t: 0, label: 'measured', points: [{ value: 0, of: 'condition A, replicate r1' }, { value: 0, of: 'condition B, replicate r1' }] })
    // half way: the earlier time
    expect(nearestMeasured(log2, 15)).toMatchObject({ t: 0 })
    // on fold change: 2^value, under the card's label
    const fc = nearestMeasured(nodeMeasured(site, { ...ctx, scale: 'fc' }), 30) as MeasuredNear
    expect(fc.label).toBe('measured, as fold change from its log2 values (computed by the atlas)')
    expect(fc.points.map((p) => p.value)).toEqual([2 ** 1.1, 2 ** 0.4, 2 ** 0.6])
    // a node with no measured value: none, never 0
    expect(nearestMeasured(nodeMeasured(graph.nodes.find((n) => n.key === 'kinase:K1')!, ctx), 30)).toBeNull()
  })

  it('the band’s hover card: measured values the card does not draw are said not drawn, with the card’s reason, never "no measured value"', () => {
    const ctx = { knobs: KNOBS, parity: PARITY, graph, entities: ENTITIES, studyKey: 'S1', fitted: null, fittedFrom: 'simulated' as const, changed: null, units: {}, scale: 'log2' as const }
    const site = graph.nodes.find((n) => n.key === 'site:P1_S_5')!
    // on a scale the model is not on: the card's note says why
    const other = [0, 30].map((t) => ({ ...meas('P1-S-5-phospho', 'ptm_site', t, 2), value_type: 'intensity_raw' }))
    const card = cardCurves(site, { ...ctx, measured: other })
    expect(card.note).toMatch(/measured not drawn: /)
    const why = /measured not drawn: (.*?)(?: · |$)/.exec(card.note!)![1]
    expect(nearestMeasured(nodeMeasured(site, { ...ctx, measured: other }), 30)).toEqual({ notDrawn: `not drawn: ${why}` })
    // fold change values with no log2 (≤ 0), on log2: every one left out, with the card's reason
    const fc = [0, 30].map((t) => ({ ...meas('P1-S-5-phospho', 'ptm_site', t, t ? -1 : 0), value_type: 'fold change' }))
    const left = cardCurves(site, { ...ctx, measured: fc }).measuredLeftOut
    expect(left.length).toBeGreaterThan(0)
    expect(nearestMeasured(nodeMeasured(site, { ...ctx, measured: fc }), 30)).toEqual({ notDrawn: `not drawn: ${left.map((l) => l.reason).join('; ')}` })
    // some drawn: the nearest drawn ones, as before
    const some = [...fc, { ...meas('P1-S-5-phospho', 'ptm_site', 60, 2), value_type: 'fold change' }]
    expect(nearestMeasured(nodeMeasured(site, { ...ctx, measured: some }), 30)).toMatchObject({ t: 60, points: [{ value: 1 }] })
  })

  it('the CSV: a column per condition and replicate, a value at a time another of them has taken in a column of its own', () => {
    const lines = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')
    const cols = lines[1].split(/,(?=")/).slice(0, 4)
    expect(cols).toEqual([
      'time (min)',
      '"GENEA S5 phospho · measured, condition A, replicate r1 · log2 fold change"',
      '"GENEA S5 phospho · measured, condition B, replicate r1 · log2 fold change"',
      '"GENEA S5 phospho · measured, condition B, replicate r1, value 2 at the same time · log2 fold change"',
    ])
    // every measured value is in the file: 1.1 (A), 0.4 and 0.6 (B) at 30
    expect(lines.slice(2).map((l) => l.split(',').slice(0, 4))).toEqual([['0', '0', '0', ''], ['30', '1.1', '0.4', '0.6'], ['60', '', '', '']])
  })
})

describe('the curve cards on a scale', () => {
  const ctx = (o: Partial<CardContext> = {}): CardContext => ({
    knobs: KNOBS, parity: PARITY, graph, entities: ENTITIES, studyKey: 'S1', measured: MEASURED,
    fitted: sim({ Kt_K1: [1, 1, 1], X_P1_S_5: [0.5, 1, 2], X_P1_T_9: [2, 2, 1], R_P1: [4, 6, 8], Ptotal_P1: [3, 3, 3] }),
    fittedFrom: 'simulated', changed: null, units: { Ptotal_P1: 'invented unit' }, doseRow: 'K1 inhibited', ...o,
  })
  const node = (k: string) => graph.nodes.find((n) => n.key === k)!

  // every value with no log2 is said, never a silent gap
  it('a stored fold change ≤ 0, and a simulated one where no tolerance is stated', () => {
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', parity: null, fittedFrom: 'stored', fitted: sim({ X_P1_S_5: [1, 0, -2] }), units: { X_P1_S_5: 'fold change' } }))
    expect(c.fitted!.map((p) => p.y)).toEqual([0, null, null])
    expect(c.floorNotes).toEqual([expect.stringMatching(/^as fitted: the value is ≤ 0, so it has no log2 (from|at) t ≈ .+: not drawn there$/)])
    const csv = curvesCsv([c], { timeUnit: 'min', header: [] })
    expect(csv).toMatch(/as fitted, stored trajectories · [^"\n]*empty [^"\n]*: ≤ 0, so no log2/)
  })
  const header = (c: ReturnType<typeof cardCurves>) => curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')[1]

  it('fold change is the default and every line is positive', () => {
    const doses = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 - fraction * 0.9, 2 - fraction * 1.9] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ changed: sim({ X_P1_S_5: [0.5, 1e-12, 4] }), doses }))
    // as fitted 0.5, 1, 2 over its value at t = 0: 1, 2, 4, drawn as they are; your change's 1e-12 too (no gap)
    expect(c.fitted).toEqual([{ t: 0, y: 1 }, { t: 30, y: 2 }, { t: 60, y: 4 }])
    expect(c.changed).toEqual([{ t: 0, y: 1 }, { t: 30, y: 2e-12 }, { t: 60, y: 8 }])
    for (const line of [c.fitted!, c.changed!, ...c.doses!.map((d) => d.pts), c.measured]) for (const p of line) expect(p.y).toBeGreaterThan(0)
    expect([c.scale, c.lineScale, c.note]).toEqual(['fold change over t = 0', 'fold change over t = 0', null])
    // no log2, so nothing at or below the solver's tolerance is left out, and no note says so
    expect(c.floorNotes).toEqual([])
    expect(c.below).toEqual({ fitted: [], changed: [] })
    expect(header(c)).toContain('"GENEA S5 phospho · as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · fold change over t = 0"')
    expect(header(c)).toContain('"GENEA S5 phospho · K1 inhibited, dose 100 %, alone on the model as fitted, simulated by the atlas (sbmlsim-core 0.106.0) · fold change over t = 0"')
    // a card without measured values, and one in its own unit, stay as they are
    expect(cardCurves(node('site:P1_T_9'), ctx()).fitted!.map((p) => p.y)).toEqual([1, 1, 0.5])
    expect(cardCurves(node('protein:P1'), ctx()).fitted!.map((p) => p.y)).toEqual([3, 3, 3])
  })

  it('measured log2 values are drawn as 2^value on fold change and named so', () => {
    const c = cardCurves(node('site:P1_S_5'), ctx())
    expect(c.measured).toEqual([{ t: 0, y: 1, replicate: 'r1', condition: null }, { t: 30, y: 2 ** 1.1, replicate: 'r1', condition: null }, { t: 30, y: 2 ** 0.9, replicate: 'r2', condition: null }])
    expect(c.labels.measured).toBe('measured, as fold change from its log2 values (computed by the atlas)')
    // what cannot be placed is counted as before
    expect(c.measuredLeftOut).toEqual([{ reason: 'the measured value is null (missing)', count: 1 }, { reason: 'the measured time unit is hours, not minutes', count: 1 }])
    expect(c.computed).toEqual(['fold change from the measured log2 values'])
    expect(header(c)).toContain('"GENEA S5 phospho · measured, as fold change from its log2 values (computed by the atlas), replicate r1 · fold change over t = 0"')
    // on log2 fold change: as stored, and the model lines put on their scale, as before
    const log2 = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2' }))
    expect(log2.measured.map((p) => p.y)).toEqual([0, 1.1, 0.9])
    expect(log2.labels.measured).toBe('measured')
    expect(log2.computed).toEqual(['log2 of the model’s fold change'])
    expect(header(log2)).toContain('"GENEA S5 phospho · measured, replicate r1 · log2 fold change"')
  })

  it('on log2 a value at or below atol is a gap with its note, on fold change it is drawn', () => {
    const knockout = sim({ X_P1_S_5: [0.5, 1e-12, 1e-12] })
    const fc = cardCurves(node('site:P1_S_5'), ctx({ changed: knockout }))
    expect(fc.changed!.map((p) => p.y)).toEqual([1, 2e-12, 2e-12])
    expect([fc.floorNotes, fc.below.changed]).toEqual([[], []])
    const log2 = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: knockout }))
    expect(log2.changed!.map((p) => p.y)).toEqual([0, null, null])
    expect(log2.floorNotes).toEqual(["your change is at or below the solver's tolerance (atol 1e-8) from t ≈ 30 min on: no log2 drawn there"])
    // a card without measured values follows the scale too: log2 of its fold change, computed by the atlas, said so
    const t9 = cardCurves(node('site:P1_T_9'), ctx({ scale: 'log2', changed: sim({ X_P1_T_9: [2, 1e-12, 4] }) }))
    expect(t9.changed!.map((p) => p.y)).toEqual([0, null, 1])
    expect(t9.fitted!.map((p) => p.y)).toEqual([0, 0, -1])
    expect([t9.scale, t9.lineScale]).toEqual(['log2 of fold change over t = 0, computed by the atlas', 'log2 of fold change over t = 0, computed by the atlas'])
    expect(t9.note).toBe('model lines: log2 of their fold change over t = 0 (computed by the atlas)')
    expect(t9.floorNotes).toEqual(["your change is at or below the solver's tolerance (atol 1e-8) at t ≈ 30 min: no log2 drawn there"])
    // a line in its own unit is not a fold change: drawn as it is on both scales, its words unchanged
    const protein = cardCurves(node('protein:P1'), ctx({ scale: 'log2' }))
    expect([protein.fitted!.map((p) => p.y), protein.scale, protein.note]).toEqual([[3, 3, 3], 'invented unit, as stored', null])
    const kinase = cardCurves(node('kinase:K1'), ctx({ scale: 'log2' }))
    expect([kinase.fitted!.map((p) => p.y), kinase.scale]).toEqual([[1, 1, 1], "the model's own amounts, as simulated"])
  })

  it('a measured value ≤ 0 has no log2 and is counted', () => {
    // invented: a site measured as a fold change, which the model's fold change is compared with as stored
    const fcMeas = [[0, 1, 'r1'], [30, 0, 'r1'], [60, -0.5, 'r1'], [60, 2, 'r2']].map(([t, v, r]) => ({ ...meas('P1-T-9-phospho', 'ptm_site', t as number, v as number, r as string), value_type: 'fold change' }))
    const log2 = cardCurves(node('site:P1_T_9'), ctx({ scale: 'log2', measured: fcMeas }))
    expect(log2.measured).toEqual([{ t: 0, y: 0, replicate: 'r1', condition: null }, { t: 60, y: 1, replicate: 'r2', condition: null }])
    expect(log2.measuredLeftOut).toEqual([{ reason: 'the measured value is ≤ 0, so it has no log2', count: 2 }])
    expect(log2.labels.measured).toBe('measured, as log2 of its fold change values (computed by the atlas)')
    expect(log2.computed).toEqual(['log2 of the model’s fold change', 'log2 of the measured fold change'])
    // on fold change they are drawn as they are
    const fc = cardCurves(node('site:P1_T_9'), ctx({ measured: fcMeas }))
    expect(fc.measured.map((p) => p.y)).toEqual([1, 0, -0.5, 2])
    expect([fc.measuredLeftOut, fc.labels.measured, fc.scale]).toEqual([[], 'measured', 'fold change'])
  })

  it('Δ follows the scale: on fold change FC_dose − FC_fitted, its axis and CSV named so', () => {
    const doses = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 - fraction * 0.4, 2 - fraction] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ doses, delta: true }))
    for (const [i, f] of [0.25, 0.5, 0.75, 1].entries()) expect(c.deltas![i].pts.map((p) => p.y)).toEqual([0, (1 - f * 0.4) / 0.5 - 2, (2 - f) / 0.5 - 4])
    expect(c.deltaAxis).toBe('Δ fold change from as fitted (computed by the atlas)')
    for (const p of [25, 50, 75, 100]) expect(header(c)).toContain(`GENEA S5 phospho · K1 inhibited, dose ${p} %, alone on the model as fitted, Δ fold change from as fitted (computed by the atlas)`)
    expect(c.computed).toContain('Δ of each dose line from as fitted')
    // a card in the model's own amounts: a clean noun phrase, never "Δ the model's own amounts…"
    const k = cardCurves(node('kinase:K1'), ctx({ doses: doses.map((d) => ({ ...d, result: sim({ Kt_K1: [1, 1 - d.fraction, 1] }) })), delta: true }))
    expect(k.deltaAxis).toBe("Δ amount (the model's own units) from as fitted (computed by the atlas)")
    const p = cardCurves(node('protein:P1'), ctx({ doses: doses.map((d) => ({ ...d, result: sim({ Ptotal_P1: [3, 3, 3 - d.fraction] }) })), delta: true }))
    expect(p.deltaAxis).toBe('Δ value (invented unit) from as fitted (computed by the atlas)')
  })

  it('the Δ view names what it does not draw, the derived curve too, and keeps only the notes of the lines it draws', () => {
    // your change at the solver's floor (a line Δ does not draw); the 100 % dose likewise (a line it draws)
    const doses = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 - fraction * 0.4, fraction === 1 ? 1e-12 : 2 - fraction] }) }))
    const c = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', changed: sim({ X_P1_S_5: [0.5, 1e-12, 1e-12] }), doses, delta: true, derived: { rows: [], sources: [] } }))
    expect(c.floorNotes[0]).toMatch(/^your change is at or below/)
    expect(c.deltaNotes).toEqual([
      'Δ view: only the dose response is drawn, as change from as fitted; your change, measured values, the derived (ptmcurve) curve and change points are not shown',
      'model lines: log2 of their fold change over t = 0 (computed by the atlas)',
      "K1 inhibited, dose 100 % is at or below the solver's tolerance (atol 1e-8) at t ≈ 60 min: no log2 drawn there",
    ])
    // without the derived chip, the line does not name it
    expect(cardCurves(node('site:P1_S_5'), ctx({ doses, delta: true })).deltaNotes![0]).toBe(DELTA_NOTE)
  })

  it('stillness is judged on amounts, whatever the view scale', () => {
    const tol = { atol: 1e-8, rtol: 1e-8, factor: 100 }
    const words = 'no dose moves this curve beyond the engine’s tolerance (atol 1e-8, rtol 1e-8, factor 100)'
    // as fitted falls to 2e-8 by 60 min; every dose stays within the engine's rule of it in amounts (|6e-8 − 2e-8| ≤
    // 100 · (1e-8 + 1e-8 · 2e-8)), the tolerance being stated in amounts: still on both scales, though its log2 is 1.6
    // above as fitted's there
    const fitted = sim({ X_P1_S_5: [0.5, 1, 2e-8] })
    const doses = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1 + 1e-8, 6e-8] }) }))
    for (const scale of ['fc', 'log2'] as const) expect(cardCurves(node('site:P1_S_5'), ctx({ scale, fitted, doses, delta: true, tol })).deltaStill, scale).toBe(words)
    // drawn all the same, and the axis widens to hold it: no line is cut off unsaid
    const log2 = cardCurves(node('site:P1_S_5'), ctx({ scale: 'log2', fitted, doses, delta: true, tol }))
    expect(log2.deltas![3].pts[2].y).toBeCloseTo(Math.log2(3), 9)
    const d = deltaDomain(log2.deltas!.map((x) => x.pts.map((p) => p.y)), true)
    expect([d.lo, d.off]).toEqual([0, [false, false, false, false]])
    expect(d.hi).toBeCloseTo(Math.log2(3), 9)
    // a dose that moves the amounts beyond the rule is a dose response on both scales, however small it looks there
    const moved = [0.25, 0.5, 0.75, 1].map((fraction) => ({ fraction, result: sim({ X_P1_S_5: [0.5, 1, 2e-8 + 1e-5] }) }))
    for (const scale of ['fc', 'log2'] as const) expect(cardCurves(node('site:P1_S_5'), ctx({ scale, fitted, doses: moved, delta: true, tol })).deltaStill, scale).toBeNull()
  })

  it("on fold change a value at the solver's floor is drawn and shown as at the floor, never as digits", () => {
    const tol = { atol: 1e-8, rtol: 1e-8, factor: 100 }
    const fitted = ctx().fitted!
    // your change falls to the solver's noise: amounts of 1e-12 at 30 min and −1e-40 at 60, at or below atol 1e-8
    const changed = sim({ ...Object.fromEntries([...fitted.series].map(([k, v]) => [k, [...v]])), X_P1_S_5: [0.5, 1e-12, -1e-40] })
    const c = cardCurves(node('site:P1_S_5'), ctx({ changed }))
    // drawn as it is (no gap on fold change), judged on the amounts
    expect(c.changed!.map((p) => p.y)).toEqual([1, 2e-12, -2e-40])
    expect(c.below.changed).toEqual([])
    expect(c.atFloor).toEqual({ fitted: [], changed: [{ from: 30, to: 60, end: true }] })
    // the card says once that such values are drawn as they are
    expect(c.floorDrawn).toBe("values at the solver's floor (≤ atol 1e-8) are drawn as they are, not as measured values")
    expect(cardCurves(node('site:P1_S_5'), ctx()).floorDrawn).toBeNull()
    // the CSV keeps the numbers and names the floor in the column
    const csv = curvesCsv([c], { timeUnit: 'min', header: [] }).trimEnd().split('\n')
    expect(csv[1]).toContain(`"GENEA S5 phospho · your change, simulated by the atlas (sbmlsim-core 0.106.0) · fold change over t = 0 · at the solver's floor (≤ atol 1e-8) from t ≈ 30 min on, kept as it is"`)
    const col = csv[1].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).findIndex((h) => h.includes('your change'))
    expect(csv.slice(2).map((r) => r.split(',')[col])).toEqual(['1', '2e-12', '-2e-40'])
    // the band's hover card: the words in place of the digits, ▼ from the amounts, on the run's own atol
    const scaled = scaledCurves(fitted, changed, { knobs: KNOBS, parity: PARITY, units: {}, fittedFrom: 'simulated', scale: 'fc' })
    expect(nodeCard(node('site:P1_S_5'), fitted, changed, 30, { tolerance: tol, timeUnit: 'min', scaled }).rows).toEqual([
      { label: 'as fitted', value: '2' }, { label: 'your change', value: "at the solver's floor (≤ atol 1e-8)", dir: -1 },
    ])
    expect(nodeCard(node('site:P1_S_5'), fitted, changed, 60, { tolerance: tol, timeUnit: 'min', scaled }).rows[1].value).toBe("at the solver's floor (≤ atol 1e-8)")
    // on log2 fold change they are gaps, said as before, and no line says they are drawn
    const lg = cardCurves(node('site:P1_S_5'), ctx({ changed, scale: 'log2' }))
    expect([lg.floorDrawn, lg.below.changed, lg.atFloor.changed]).toEqual([null, [{ from: 30, to: 60, end: true }], []])
  })
})

// ------------------------------------------------------------------ model.ts
describe('opening a model', () => {
  const handle = { runId: 'r1', knobs: KNOBS, parity: PARITY } as unknown as ModelHandle
  const atlas = {} as never

  it("an engine that fails to start is a model that does not run here, with the reason in one sentence", async () => {
    const r = await openSafely('r1', atlas, async () => {
      throw new Error('the worker failed')
    })
    expect(r).toEqual({ reason: 'engine', detail: "This browser could not start the model's engine (sbmlsim-core 0.106.0), so it is not run: the worker failed." })
    expect(await openSafely('r1', atlas, async () => handle)).toBe(handle)
    const no = { reason: 'no-simd', detail: 'This browser cannot run the model.' } as const
    expect(await openSafely('r1', atlas, async () => no)).toBe(no)
  })

  it('a refused file stays loud: the snapshot or the site is not what it says', async () => {
    const refused = new IntegrityError('runs/r1/engine/model.wasm', 'aa', 'bb')
    await expect(openSafely('r1', atlas, async () => { throw refused })).rejects.toBe(refused)
    const wasm = new WasmRefused('wasm/sbmlsim/engine.wasm was refused: its sha256 is bb, wasm/manifest.json lists aa.')
    await expect(openSafely('r1', atlas, async () => { throw wasm })).rejects.toBe(wasm)
  })
})

describe('a held model the engine closed', () => {
  const handle = (id: string) => ({ runId: 'r1', knobs: KNOBS, parity: PARITY, id }) as unknown as ModelHandle
  const result = sim({ X_P1_S_5: [1, 1, 1] })
  const s = { experiments: [], params: {} }

  it('is opened again once and the simulation retried', async () => {
    const held = { handle: handle('old') }
    const simulate = vi.fn(async (h: ModelHandle) => {
      if ((h as unknown as { id: string }).id === 'old') throw new Error('The model of run r1 was closed: open it again.')
      return result
    })
    const openModel = vi.fn(async () => handle('new'))
    expect(await simulateHeld(held, s, undefined, { simulate, openModel })).toBe(result)
    expect(openModel).toHaveBeenCalledTimes(1)
    expect((held.handle as unknown as { id: string }).id).toBe('new')
  })

  it('a second failure, or a model that cannot open again, throws its reason', async () => {
    const simulate = vi.fn(async () => {
      throw new Error('closed again')
    })
    await expect(simulateHeld({ handle: handle('old') }, s, undefined, { simulate, openModel: async () => handle('new') })).rejects.toThrow('closed again')
    expect(simulate).toHaveBeenCalledTimes(2)
    await expect(simulateHeld({ handle: handle('old') }, s, undefined, { simulate, openModel: async () => ({ reason: 'no-model', detail: 'The snapshot has no run r1.' }) })).rejects.toThrow('The snapshot has no run r1.')
  })

  it('an abort is not a closed model: it is thrown as it is, nothing is opened', async () => {
    const abort = new DOMException('replaced', 'AbortError')
    const openModel = vi.fn()
    await expect(simulateHeld({ handle: handle('old') }, s, undefined, { simulate: async () => { throw abort }, openModel })).rejects.toBe(abort)
    expect(openModel).not.toHaveBeenCalled()
  })
})

describe('where another model of the study opens', () => {
  // the words the model switcher says of another model: what resolveEntity will make of the link's entity there
  it('at the entity, at a site of it, or at its first entity when it lacks the one asked for; nothing when it has none', () => {
    expect(opensWords(KNOBS, ENTITIES, 'P1', 'GENEA')).toBe('opens at GENEA')
    expect(opensWords(KNOBS, ENTITIES, 'K1', 'K1')).toBe('opens at K1')
    // a site's id opens its gene at the site: said with the site, not the gene alone
    expect(opensWords(KNOBS, ENTITIES, 'P1-T-9-phospho', 'GENEA')).toBe('opens at GENEA, site T_9')
    // a model without it opens at its first entity, as its page then says
    const without = { ...KNOBS, kinases: [] }
    expect(opensWords(without, ENTITIES, 'K1', 'K1')).toBe('opens at GENEA (K1 is not in this model)')
    expect(opensWords(KNOBS, ENTITIES, null, null)).toBe('opens at GENEA')
    expect(opensWords({ ...KNOBS, kinases: [], genes: [], sites: [], edges: [] }, ENTITIES, 'P1', 'GENEA')).toBeNull()
  })
})
