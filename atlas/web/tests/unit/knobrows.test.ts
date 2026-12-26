// The knobs panel's rows (src/lib/explore/knobrows.ts, the layout Experiments and Parameters share) and what an
// experiment cannot change (scenario.ts), on a Knobs of INVENTED names and values shaped like the demo's knobs.json.
import { describe, expect, it } from 'vitest'
import type { Knobs, KnobParameter } from '../../src/lib/engine/types'
import {
  changeItems, doseOf, doseRowWords, doseRunKey, doseRuns, editExperiment, editParameter, experimentGroups, filterGroups, FOLD_AT, parameterGroups, startsFolded, windowRefusal, withDose, withWindow,
  type KnobGroup, type KnobRow,
} from '../../src/lib/explore/knobrows'
import { d5Misses, decode, encode, NEVER, toValues, type Experiment, type Scenario } from '../../src/lib/explore/scenario'

const param = (id: string, sbml_id: string | null, value: number | null, o: Partial<KnobParameter> = {}): KnobParameter => ({
  id, sbml_id, layer: 'mrna', used: true, label: null, group: null, unit: null, value, lower: 0.001, upper: 10,
  status: 'interior', identifiability_label: 'not assessed', profile_lower: null, profile_upper: null, ...o,
})
const kinase = (id: string, pulse = true) => ({
  id, label: null, ck: `ck_${id}`, inh: `atlas_inh_${id}`, ton: `atlas_ton_${id}`, toff: `atlas_toff_${id}`,
  pulse_toff: pulse ? `atlas_pulse_toff_${id}` : null, pulse_tau: pulse ? `atlas_pulse_tau_${id}` : null,
})
const KNOBS: Knobs = {
  parameters: [
    param('A_i[P1]', 'A_P1', 0.08), param('A_i[P2]', 'A_P2', 0.4),
    param('c_k[K1]', 'ck_K1', 0.5, { layer: 'kinase' }), param('c_k[K2]', 'ck_K2', 2, { layer: 'kinase', status: 'at_bound', upper: 2 }),
    param('tf_scale', 'tf_scale', 4, { lower: 0.5, upper: 5, status: 'above_resolvable_rate', profile_lower: 3, profile_upper: 4.5 }),
    param('C_i[T1]', 'C_T1', 0.5, { layer: 'protein', lower: 0.5, upper: 0.5, status: 'fixed_no_data_influence' }),
    param('E_i[T1]', 'E_T1', 1, { layer: 'phospho', used: false }),
    param('X_i[Q]', null, 1, { layer: 'phospho' }),
    param('B_i[P1]', 'B_P1', null, { layer: 'mrna' }),
  ],
  kinases: [kinase('K1'), kinase('K2', false), { id: 'K3', label: null, ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }],
  genes: [{ id: 'P1', label: null, A: 'A_P1' }, { id: 'P2', label: null, A: 'A_P2' }, { id: 'P3', label: null, A: null }],
  sites: [{ id: 'P1_S_5', gene: 'P1', label: 'S_5' }],
  edges: [{ kind: 'kinase-site', from: 'K1', to: 'P1_S_5', param: 'atlas_w_K1__P1_S_5', value: 1 },
    { kind: 'tf-gene', from: 'T1', to: 'P2', param: 'atlas_w_T1__P2', value: -0.5 }],
  species: [], omitted: [], reaction_pairs: [], unpaired: [], t_end: 240, measured_times: [0, 5], time_unit: 'min',
  solver: { atol: 1e-8, rtol: 1e-8, max_steps: 200000, from: { atol: null, rtol: null, max_steps: null } },
}
const NAMES: Record<string, string> = { P1: 'GENEA', P2: 'GENEB', T1: 'GENET' }
const name = (id: string) => NAMES[id] ?? id
const none: Scenario = { experiments: [], params: {} }
const row = (groups: KnobGroup[], id: string): KnobRow => groups.flatMap((g) => g.rows).find((r) => r.id === id)!
const group = (groups: KnobGroup[], label: string) => groups.find((g) => g.label === label)!

describe('the knob rows (Experiments and Parameters share them)', () => {
  it('groups with more than 8 rows start folded; the filter searches every group', () => {
    const rows = (n: number, prefix: string): KnobRow[] => Array.from({ length: n }, (_, i) => ({
      id: `${prefix}${i}`, label: `${prefix} row ${i}`, name: `${prefix} row ${i}`, search: `${prefix} row ${i} id${prefix}${i}`, control: { kind: 'toggle', on: false },
      status: 'kept', changed: false, disabled: null, more: false,
    }))
    const groups: KnobGroup[] = [{ id: 'a', label: 'Eight rows', rows: rows(FOLD_AT, 'alpha') }, { id: 'b', label: 'Nine rows', rows: rows(FOLD_AT + 1, 'beta') }]
    expect(FOLD_AT).toBe(8)
    expect(groups.map(startsFolded)).toEqual([false, true])
    // the filter finds rows in a folded group as in an open one, by any word of the row (case aside); a group without a
    // match is left out, and a group whose name matches keeps every row
    expect(filterGroups(groups, 'BETA ROW 8').map((g) => [g.id, g.rows.map((r) => r.id)])).toEqual([['b', ['beta8']]])
    expect(filterGroups(groups, 'row 3').map((g) => [g.id, g.rows.map((r) => r.id)])).toEqual([['a', ['alpha3']], ['b', ['beta3']]])
    expect(filterGroups(groups, 'idalpha7').map((g) => g.rows.map((r) => r.id))).toEqual([['alpha7']])
    expect(filterGroups(groups, 'nine').map((g) => g.rows.length)).toEqual([FOLD_AT + 1])
    expect(filterGroups(groups, 'nothing like it')).toEqual([])
    expect(filterGroups(groups, '  ')).toEqual(groups)
    // the experiments of a real model: one row per target, and the filter reaches every group
    const ex = experimentGroups(KNOBS, none, name)
    expect(ex.map((g) => [g.label, g.rows.length])).toEqual([
      ['Inhibit a kinase', 3], ['Knock out a kinase', 3], ['Knock down a gene', 3], ['Remove an interaction', 2], ['Withdraw a stimulus', 2], ['Preset D5', 1],
    ])
    expect(filterGroups(ex, 'genea').map((g) => [g.label, g.rows.map((r) => r.label)])).toEqual([['Knock down a gene', ['GENEA']], ['Remove an interaction', ['K1 → GENEA S_5']]])
  })

  it('experiment rows: ◆ at the model as fitted, the status in words, and what the model has no knob for said so', () => {
    const s = decode(encode({ experiments: [{ kind: 'inhibit', kinase: 'K1', fraction: 0.8 }, { kind: 'remove', edge: 'atlas_w_T1__P2' }, { kind: 'knockout', kinase: 'K1' }], params: {} }), KNOBS).scenario
    const g = experimentGroups(KNOBS, s, name)
    const inh = row(g, 'inhibit:K1')
    expect(inh).toMatchObject({ label: 'K1', name: 'Inhibit K1', status: '80 %', changed: true, disabled: null, more: true })
    expect(inh.control).toEqual({ kind: 'slider', min: 0, max: 100, step: 1, value: 80, ref: 0, band: null })
    expect(row(g, 'inhibit:K2')).toMatchObject({ status: 'no change', changed: false, disabled: null })
    // K3 has no inhibition parameter: disabled, and the status says why
    expect(row(g, 'inhibit:K3')).toMatchObject({ status: 'not in this model', disabled: 'not in this model', more: false })
    expect(row(g, 'knockout:K1')).toMatchObject({ status: 'knocked out', changed: true, control: { kind: 'toggle', on: true } })
    expect(row(g, 'knockout:K2')).toMatchObject({ status: 'kept', changed: false })
    expect(row(g, 'knockout:K3').disabled).toBe('not in this model')
    expect(row(g, 'knockdown:P1')).toMatchObject({ label: 'GENEA', status: 'no change', control: { kind: 'slider', min: 0, max: 100, value: 0, ref: 0 } })
    expect(row(g, 'knockdown:P3')).toMatchObject({ status: 'not in this model', disabled: 'not in this model' })
    expect(row(g, 'remove:atlas_w_K1__P1_S_5')).toMatchObject({ label: 'K1 → GENEA S_5', status: 'kept', control: { kind: 'toggle', on: false } })
    expect(row(g, 'remove:atlas_w_T1__P2')).toMatchObject({ label: 'GENET → GENEB', status: 'removed', changed: true })
    expect(group(g, 'Inhibit a kinase').rows.filter((r) => r.changed)).toHaveLength(1)
  })

  it('withdraw a stimulus: only kinases with a pulse; at t, and over τ with its ◆ at the model’s own value', () => {
    const fitted = toValues(none, KNOBS)
    const g = experimentGroups(KNOBS, none, name)
    expect(group(g, 'Withdraw a stimulus').rows.map((r) => r.id)).toEqual(['withdraw-at:K1', 'withdraw-tau:K1'])
    const at = row(g, 'withdraw-at:K1'), tau = row(g, 'withdraw-tau:K1')
    expect(at).toMatchObject({ status: 'no change', changed: false, control: { kind: 'slider', min: 0, max: 240, value: 240, ref: 240 } })
    // τ's reference is the lifted model's own pulse_tau, never a default of the page; nothing to change before "at t"
    expect(tau.control).toMatchObject({ kind: 'slider', value: fitted.get('atlas_pulse_tau_K1'), ref: fitted.get('atlas_pulse_tau_K1') })
    expect(tau.disabled).toMatch(/at t/)
    // disabled: the status says why, in words (never a bare value)
    expect(tau.status).toBe('move ‘at t’ first')
    const s = editExperiment(none, KNOBS, 'withdraw-at:K1', 60)
    // withdrawn, τ still the model's own: no change
    expect(row(experimentGroups(KNOBS, s, name), 'withdraw-tau:K1')).toMatchObject({ status: 'no change', changed: false, disabled: null })
    expect(s.experiments).toEqual([{ kind: 'withdraw', kinase: 'K1', toff: 60, tau: fitted.get('atlas_pulse_tau_K1') }])
    const s2 = editExperiment(s, KNOBS, 'withdraw-tau:K1', 10)
    expect(s2.experiments).toEqual([{ kind: 'withdraw', kinase: 'K1', toff: 60, tau: 10 }])
    const g2 = experimentGroups(KNOBS, s2, name)
    expect(row(g2, 'withdraw-at:K1')).toMatchObject({ status: 'at 60 min', changed: true })
    expect(row(g2, 'withdraw-tau:K1')).toMatchObject({ status: '10 min', changed: true, disabled: null })
    // back at the end of the run: no withdrawal
    expect(editExperiment(s2, KNOBS, 'withdraw-at:K1', 240).experiments).toEqual([])
  })

  it('edits: a fraction of 0 is no change, toggles add and remove, the window and the dose response wrap the row', () => {
    let s = editExperiment(none, KNOBS, 'inhibit:K1', 80)
    expect(s.experiments).toEqual([{ kind: 'inhibit', kinase: 'K1', fraction: 0.8 }])
    s = withWindow(s, 'K1', 30, 60)
    expect(s.experiments).toEqual([{ kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30, toff: 60 }])
    // a window the model cannot take is refused, with the reason in words (as decode refuses it), and changes nothing
    expect(windowRefusal(30, 60)).toBeNull()
    expect(windowRefusal(null, null)).toBeNull()
    expect(windowRefusal(60, 30)).toBe('the window must end after it starts')
    expect(windowRefusal(null, 0)).toBe('the window must end after it starts')
    expect(windowRefusal(-5, null)).toBe('the window cannot start before t = 0')
    expect(windowRefusal(Number.NaN, 60)).toBe('a time must be a number')
    expect(withWindow(s, 'K1', 60, 30)).toBe(s)
    expect(withWindow(s, 'K1', -5, null)).toBe(s)
    s = withDose(s, 'inhibit:K1', true)
    expect(s.experiments).toEqual([{ kind: 'dose', of: { kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30, toff: 60 } }])
    expect(doseOf(s)).toEqual(s.experiments[0])
    // the doses simulated: that row alone on the model as fitted; 0 % is the model as fitted, never simulated
    const runs = doseRuns(doseOf(s)!, KNOBS)
    expect(runs.map((r) => r.fraction)).toEqual([0.25, 0.5, 0.75, 1])
    expect(runs[0].scenario).toEqual({ experiments: [{ kind: 'inhibit', kinase: 'K1', fraction: 0.25, ton: 30, toff: 60 }], params: {} })
    // the fraction moves inside the dose; the row says both
    s = editExperiment(s, KNOBS, 'inhibit:K1', 50)
    expect(s.experiments).toEqual([{ kind: 'dose', of: { kind: 'inhibit', kinase: 'K1', fraction: 0.5, ton: 30, toff: 60 } }])
    expect(row(experimentGroups(KNOBS, s, name), 'inhibit:K1').status).toBe('50 %, dose')
    // one dose response at a time: a second row's takes its place
    const both = withDose(editExperiment(s, KNOBS, 'knockdown:P2', 25), 'knockdown:P2', true)
    expect(both.experiments).toEqual([{ kind: 'inhibit', kinase: 'K1', fraction: 0.5, ton: 30, toff: 60 }, { kind: 'dose', of: { kind: 'knockdown', gene: 'P2', fraction: 0.25 } }])
    expect(withDose(s, 'inhibit:K1', false).experiments).toEqual([{ kind: 'inhibit', kinase: 'K1', fraction: 0.5, ton: 30, toff: 60 }])
    // to 0 %: the row's change goes, its window and dose with it
    expect(editExperiment(s, KNOBS, 'inhibit:K1', 0).experiments).toEqual([])
    const t = editExperiment(editExperiment(none, KNOBS, 'knockout:K2', true), KNOBS, 'remove:atlas_w_K1__P1_S_5', true)
    expect(t.experiments).toEqual([{ kind: 'knockout', kinase: 'K2' }, { kind: 'remove', edge: 'atlas_w_K1__P1_S_5' }])
    expect(editExperiment(t, KNOBS, 'knockout:K2', false).experiments).toEqual([{ kind: 'remove', edge: 'atlas_w_K1__P1_S_5' }])
    // a row the model has no knob for changes nothing
    expect(editExperiment(none, KNOBS, 'inhibit:K3', 50)).toEqual(none)
    // every edit is a link the page can read back
    for (const sc of [s, both, t]) expect(decode(encode(sc), KNOBS)).toEqual({ scenario: sc, dropped: [] })
  })

  it('a dose response is named by its row, and its runs are keyed on the row and its window, never on its fraction', () => {
    const dose = (of: Experiment): Experiment => ({ kind: 'dose', of })
    const inh = dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.8 })
    // the row's words, as the cards name each dose line ("K1 inhibited, dose 25 %")
    expect(doseRowWords(inh, KNOBS, name)).toBe('K1 inhibited')
    expect(doseRowWords(dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30, toff: 60 }), KNOBS, name)).toBe('K1 inhibited from t = 30 to 60 min')
    expect(doseRowWords(dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30 }), KNOBS, name)).toBe('K1 inhibited from t = 30 min on')
    expect(doseRowWords(dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30, toff: NEVER }), KNOBS, name)).toBe('K1 inhibited from t = 30 min on')
    expect(doseRowWords(dose({ kind: 'knockdown', gene: 'P1', fraction: 0.5 }), KNOBS, name)).toBe('GENEA knocked down')
    // the runs (that row alone on the model as fitted at 25 … 100 %) do not depend on the row's own fraction, nor on any
    // other change: one key for them, which only the row and its window change
    expect(doseRunKey(inh)).toBe(doseRunKey(dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.3 })))
    expect(doseRunKey(inh)).not.toBe(doseRunKey(dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30, toff: 60 })))
    expect(doseRunKey(inh)).not.toBe(doseRunKey(dose({ kind: 'inhibit', kinase: 'K2', fraction: 0.8 })))
    expect(doseRunKey(dose({ kind: 'knockdown', gene: 'P1', fraction: 0.5 }))).not.toBe(doseRunKey(dose({ kind: 'knockdown', gene: 'P2', fraction: 0.5 })))
    const runs = (e: Experiment) => doseRuns(e, KNOBS).map((r) => r.scenario)
    expect(runs(dose({ kind: 'inhibit', kinase: 'K1', fraction: 0.3 }))).toEqual(runs(inh))
  })

  it('D5 applies to every kinase and gene, and a repeated parameter set keeps the last value with a notice', () => {
    // every kinase with an inhibition to 50 %, every gene with a fitted A halved
    const fitted = toValues(none, KNOBS)
    const d5 = toValues({ experiments: [{ kind: 'd5' }], params: {} }, KNOBS)
    expect([d5.get('atlas_inh_K1'), d5.get('atlas_inh_K2'), d5.get('A_P1'), d5.get('A_P2')]).toEqual([0.5, 0.5, fitted.get('A_P1')! * 0.5, fitted.get('A_P2')! * 0.5])
    // what it cannot change is named, never silently skipped: K3 has no inhibition, P3 no fitted A
    expect(d5Misses(KNOBS)).toEqual({ kinases: ['K3'], genes: ['P3'] })
    const g = experimentGroups(KNOBS, none, name)
    expect(row(g, 'd5')).toMatchObject({ label: 'every kinase to 50 %, every gene halved', status: 'no change, 2 not in this model', control: { kind: 'apply', on: false } })
    expect(group(g, 'Preset D5').note).toBe('Not in this model, so D5 leaves them as fitted: kinase K3 (no inhibition), gene P3 (no fitted A).')
    const on = editExperiment(none, KNOBS, 'd5', true)
    expect(on.experiments).toEqual([{ kind: 'd5' }])
    expect(row(experimentGroups(KNOBS, on, name), 'd5')).toMatchObject({ status: 'applied, 2 not in this model', changed: true, control: { kind: 'apply', on: true } })
    expect(editExperiment(on, KNOBS, 'd5', false)).toEqual(none)
    // a model where D5 reaches everything says only "applied"; one where it reaches nothing cannot apply it
    const all = { ...KNOBS, kinases: KNOBS.kinases.slice(0, 2), genes: KNOBS.genes.slice(0, 2) }
    expect(d5Misses(all)).toEqual({ kinases: [], genes: [] })
    expect(row(experimentGroups(all, on, name), 'd5').status).toBe('applied')
    expect(group(experimentGroups(all, on, name), 'Preset D5').note).toBeNull()
    const nothing = { ...KNOBS, kinases: KNOBS.kinases.slice(2), genes: KNOBS.genes.slice(2) }
    expect(row(experimentGroups(nothing, none, name), 'd5')).toMatchObject({ status: 'not in this model', disabled: 'not in this model' })
    // a link that sets one parameter twice: the last value counts, and the notice says so
    const twice = decode(JSON.stringify([['set', 'A_P1', 0.1], ['set', 'A_P1', 0.2], ['set', 'A_P2', 0.3]]), KNOBS)
    expect(twice.scenario.params).toEqual({ A_P1: 0.2, A_P2: 0.3 })
    expect(twice.dropped).toEqual(['set A_P1 is given 2 times: the last value, 0.2, is kept'])
    const thrice = decode(JSON.stringify([['set', 'A_P1', 0.1], ['set', 'A_P1', 0.2], ['set', 'A_P1', 0.4]]), KNOBS)
    expect(thrice.scenario.params).toEqual({ A_P1: 0.4 })
    expect(thrice.dropped).toEqual(['set A_P1 is given 3 times: the last value, 0.4, is kept'])
  })
})

describe('the parameter rows', () => {
  it('every row of the parameters table, grouped by layer: bounds, ◆ at the fitted value, the profile band, the status in words', () => {
    const g = parameterGroups(KNOBS, none, name)
    expect(g.map((x) => [x.label, x.rows.map((r) => r.id)])).toEqual([
      ['Kinase', ['param:c_k[K1]', 'param:c_k[K2]']],
      ['Phosphorylation', ['param:E_i[T1]', 'param:X_i[Q]']],
      ['mRNA', ['param:A_i[P1]', 'param:A_i[P2]', 'param:tf_scale', 'param:B_i[P1]']],
      ['Protein', ['param:C_i[T1]']],
    ])
    // the bracketed id is searched by its name too
    expect(filterGroups(g, 'genea').flatMap((x) => x.rows.map((r) => r.id))).toEqual(['param:A_i[P1]', 'param:B_i[P1]'])
    const a = row(g, 'param:A_i[P1]')
    expect(a).toMatchObject({ label: 'A_i[P1]', status: 'no change', changed: false, disabled: null })
    // bounds 0.001 … 10 span four decades: the slider is logarithmic, its ◆ where the fitted value is
    expect(a.control).toMatchObject({ kind: 'slider', min: 0, max: 1000, step: 1, band: null })
    if (a.control.kind !== 'slider') throw new Error('a slider')
    expect(a.control.value).toBe(a.control.ref)
    expect(a.control.ref).toBe(Math.round((1000 * Math.log(0.08 / 0.001)) / Math.log(10 / 0.001)))
    expect(row(g, 'param:c_k[K2]').status).toBe('at bound')
    const tf = row(g, 'param:tf_scale')
    expect(tf.status).toBe('not resolved')
    // tf_scale's bounds 0.5 … 5 are one decade: still logarithmic (a ratio of 10); its profile band from 3 to 4.5
    if (tf.control.kind !== 'slider') throw new Error('a slider')
    expect(tf.control.band).toEqual([Math.round((1000 * Math.log(3 / 0.5)) / Math.log(10)), Math.round((1000 * Math.log(4.5 / 0.5)) / Math.log(10))])
    expect(row(g, 'param:C_i[T1]')).toMatchObject({ status: 'fixed', disabled: 'fixed: its bounds are equal' })
    expect(row(g, 'param:E_i[T1]').disabled).toBe('not used by the model')
    expect(row(g, 'param:X_i[Q]')).toMatchObject({ status: 'not in this model', disabled: 'not in this model' })
    expect(row(g, 'param:B_i[P1]').disabled).toBe('no fitted value')
  })

  it('a drag sets the value, clamped to the bounds and kept to 4 digits; back on the ◆ it is no change', () => {
    const a = row(parameterGroups(KNOBS, none, name), 'param:A_i[P1]')
    if (a.control.kind !== 'slider') throw new Error('a slider')
    const s = editParameter(none, KNOBS, 'param:A_i[P1]', 1000)
    expect(s.params).toEqual({ A_P1: 10 })
    expect(editParameter(none, KNOBS, 'param:A_i[P1]', 0).params).toEqual({ A_P1: 0.001 })
    const mid = editParameter(none, KNOBS, 'param:A_i[P1]', 500).params.A_P1
    expect(mid).toBe(+Math.sqrt(0.001 * 10).toPrecision(4))
    const r = row(parameterGroups(KNOBS, { experiments: [], params: { A_P1: mid } }, name), 'param:A_i[P1]')
    expect(r).toMatchObject({ status: '0.1', changed: true })
    expect(editParameter(s, KNOBS, 'param:A_i[P1]', a.control.ref).params).toEqual({})
    // a value rounded past a bound is the bound (a link the page can read back)
    const k = { ...KNOBS, parameters: [param('A_i[P1]', 'A_P1', 0.08, { lower: 0.0012345678, upper: 9.87654321 })] }
    expect(editParameter(none, k, 'param:A_i[P1]', 1000).params).toEqual({ A_P1: 9.87654321 })
    expect(editParameter(none, k, 'param:A_i[P1]', 0).params).toEqual({ A_P1: 0.0012345678 })
    // a disabled row changes nothing
    expect(editParameter(none, KNOBS, 'param:C_i[T1]', 10)).toEqual(none)
    expect(decode(encode(s), KNOBS)).toEqual({ scenario: s, dropped: [] })
  })
})

describe('the changes', () => {
  it('every change in words, each with the scenario without it', () => {
    const s: Scenario = {
      experiments: [
        { kind: 'dose', of: { kind: 'inhibit', kinase: 'K1', fraction: 0.8, ton: 30, toff: 60 } }, { kind: 'knockout', kinase: 'K2' }, { kind: 'knockdown', gene: 'P1', fraction: 0.5 },
        { kind: 'remove', edge: 'atlas_w_K1__P1_S_5' }, { kind: 'withdraw', kinase: 'K1', toff: 60, tau: 10 }, { kind: 'd5' },
      ],
      params: { A_P2: 0.2 },
    }
    const items = changeItems(s, KNOBS, name)
    expect(items.map((i) => i.text)).toEqual([
      'A_i[P2]: 0.4 → 0.2',
      'Inhibit K1 · 80 % · from t = 30 to 60 min · dose response 0 to 100 %',
      'Knock out K2',
      'Knock down GENEA · 50 %',
      'Remove K1 → GENEA S_5',
      'Withdraw the stimulus of K1 at t = 60 min, over τ = 10 min',
      'Preset D5: every kinase to 50 %, every gene halved',
    ])
    expect(items[0].without).toEqual({ experiments: s.experiments, params: {} })
    expect(items[2].without).toEqual({ experiments: s.experiments.filter((_, i) => i !== 1), params: s.params })
  })
})

describe('a slider’s words for a screen reader', () => {
  it('say the value with every status that does not carry it', () => {
    const rows = parameterGroups(KNOBS, { experiments: [], params: {} }, (id) => id).flatMap((g) => g.rows)
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(r.valueText).toMatch(new RegExp(`^(no fitted value|[^,]+), ${r.status.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
  })
  it('say a changed value once', () => {
    const p = KNOBS.parameters.find((x) => x.sbml_id !== null)!
    const rows = parameterGroups(KNOBS, { experiments: [], params: { [p.sbml_id!]: 0.25 } }, (id) => id).flatMap((g) => g.rows)
    expect(rows.find((r) => r.id === `param:${p.id}`)!.valueText).toBe('0.25')
  })
})
