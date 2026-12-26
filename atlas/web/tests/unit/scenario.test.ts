// Scenarios (src/lib/explore/scenario.ts) on a Knobs shaped like the demo snapshot's knobs.json (INVENTED names and
// values): what each experiment sets, and the share-link text.
import { describe, expect, it } from 'vitest'
import type { Knobs, KnobParameter } from '../../src/lib/engine/types'
import { decode, doseScenarios, encode, NEVER, scenarioKey, toValues, type Experiment, type Scenario } from '../../src/lib/explore/scenario'

const param = (sbml_id: string | null, value: number | null, lower: number | null = 0.001, upper: number | null = 10): KnobParameter => ({
  id: `p[${sbml_id}]`, sbml_id, layer: 'mrna', used: true, label: null, group: null, unit: null, value, lower, upper,
  status: 'interior', identifiability_label: 'not assessed', profile_lower: null, profile_upper: null,
})
const kinase = (id: string) => ({
  id, label: null, ck: `ck_${id}`, inh: `atlas_inh_${id}`, ton: `atlas_ton_${id}`, toff: `atlas_toff_${id}`,
  pulse_toff: `atlas_pulse_toff_${id}`, pulse_tau: `atlas_pulse_tau_${id}`,
})

const knobs: Knobs = {
  parameters: [param('A_P1', 0.08), param('A_P2', 0.4), param('ck_K1', 0.5), param('ck_K2', 2), param('tf_scale', 4, 0.5, 5),
    param(null, 1), param('B_P1', null)],
  kinases: [kinase('K1'), kinase('K2'), { id: 'K3', label: null, ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }],
  genes: [{ id: 'P1', label: null, A: 'A_P1' }, { id: 'P2', label: null, A: 'A_P2' }, { id: 'P3', label: null, A: null }],
  sites: [{ id: 'P1_S_5', gene: 'P1', label: 'S_5' }],
  edges: [{ kind: 'kinase-site', from: 'K1', to: 'P1_S_5', param: 'atlas_w_K1__P1_S_5', value: 1 },
    { kind: 'tf-gene', from: 'T1', to: 'P2', param: 'atlas_w_T1__P2', value: -0.5 }],
  species: [], omitted: [], reaction_pairs: [], unpaired: [], t_end: 240, measured_times: [0, 5], time_unit: 'min',
  solver: { atol: 1e-8, rtol: 1e-8, max_steps: 200000, from: { atol: null, rtol: null, max_steps: null } },
}

const none: Scenario = { experiments: [], params: {} }
const run = (...experiments: Experiment[]): Scenario => ({ experiments, params: {} })
/** The entries of toValues(s) that differ from the fitted model's. */
function changed(s: Scenario): Record<string, number> {
  const base = toValues(none, knobs)
  return Object.fromEntries([...toValues(s, knobs)].filter(([id, v]) => base.get(id) !== v))
}

describe('toValues', () => {
  it('the fitted scenario is every parameter, lifted default and edge weight, in knobs.json order', () => {
    const lifted = (k: string) => [[`atlas_inh_${k}`, 0], [`atlas_ton_${k}`, 0], [`atlas_toff_${k}`, NEVER],
      [`atlas_pulse_toff_${k}`, NEVER], [`atlas_pulse_tau_${k}`, 0]]
    expect(NEVER).toBe(1e300)
    expect([...toValues(none, knobs)]).toEqual([['A_P1', 0.08], ['A_P2', 0.4], ['ck_K1', 0.5], ['ck_K2', 2], ['tf_scale', 4],
      ...lifted('K1'), ...lifted('K2'), ['atlas_w_K1__P1_S_5', 1], ['atlas_w_T1__P2', -0.5]])
  })

  it('inhibit: fraction and window', () => {
    expect(changed(run({ kind: 'inhibit', kinase: 'K1', fraction: 0.3, ton: 5, toff: 60 })))
      .toEqual({ atlas_inh_K1: 0.3, atlas_ton_K1: 5, atlas_toff_K1: 60 })
    const open = toValues(run({ kind: 'inhibit', kinase: 'K1', fraction: 0.3 }), knobs)
    expect([open.get('atlas_ton_K1'), open.get('atlas_toff_K1')]).toEqual([0, NEVER])
    expect(changed(run({ kind: 'inhibit', kinase: 'K1', fraction: 7 }))).toEqual({ atlas_inh_K1: 1 })
  })

  it('knockout: ck = 0', () => {
    expect(changed(run({ kind: 'knockout', kinase: 'K2' }))).toEqual({ ck_K2: 0 })
  })

  it('knockdown: A = fitted x (1 - fraction), from the changed value if the params changed it', () => {
    expect(changed(run({ kind: 'knockdown', gene: 'P2', fraction: 0.25 }))).toEqual({ A_P2: 0.4 * 0.75 })
    const s: Scenario = { experiments: [{ kind: 'knockdown', gene: 'P2', fraction: 0.5 }], params: { A_P2: 2 } }
    expect(toValues(s, knobs).get('A_P2')).toBe(1)
  })

  it('remove: the edge weight is 0', () => {
    expect(changed(run({ kind: 'remove', edge: 'atlas_w_T1__P2' }))).toEqual({ atlas_w_T1__P2: 0 })
  })

  it('withdraw: the pulse time and time constant', () => {
    expect(changed(run({ kind: 'withdraw', kinase: 'K1', toff: 30, tau: 4 })))
      .toEqual({ atlas_pulse_toff_K1: 30, atlas_pulse_tau_K1: 4 })
  })

  it('d5: every kinase at 0.5 and every A halved', () => {
    expect(changed(run({ kind: 'd5' })))
      .toEqual({ atlas_inh_K1: 0.5, atlas_inh_K2: 0.5, A_P1: 0.04, A_P2: 0.2 })
  })

  it('dose: the experiment at its own fraction', () => {
    expect(changed(run({ kind: 'dose', of: { kind: 'inhibit', kinase: 'K1', fraction: 0.5 } }))).toEqual({ atlas_inh_K1: 0.5 })
  })

  it('experiments apply in order, and a target the model lacks changes nothing and adds no key', () => {
    const s = run({ kind: 'knockdown', gene: 'P1', fraction: 0.5 }, { kind: 'd5' })
    expect(toValues(s, knobs).get('A_P1')).toBe(0.02)
    const lacking = run({ kind: 'knockout', kinase: 'K3' }, { kind: 'inhibit', kinase: 'nobody', fraction: 1 },
      { kind: 'knockdown', gene: 'P3', fraction: 1 }, { kind: 'remove', edge: 'atlas_w_x' })
    expect([...toValues(lacking, knobs)]).toEqual([...toValues(none, knobs)])
  })

  it('parameters clamp to bounds', () => {
    const v = toValues({ experiments: [], params: { A_P1: 99, ck_K1: -1, tf_scale: 0.1, unknown: 3, A_P2: NaN, B_P1: 1 } }, knobs)
    expect([v.get('A_P1'), v.get('ck_K1'), v.get('tf_scale'), v.get('A_P2')]).toEqual([10, 0.001, 0.5, 0.4])
    expect(v.has('unknown')).toBe(false)
    expect(v.has('B_P1')).toBe(false)
  })
})

it('doseScenarios: the fraction at 0, 0.25, 0.5, 0.75 and 1', () => {
  const e: Experiment = { kind: 'inhibit', kinase: 'K1', fraction: 0.9, ton: 5 }
  const five = [0, 0.25, 0.5, 0.75, 1].map((fraction) => run({ ...e, fraction }))
  expect(doseScenarios(e, knobs)).toEqual(five)
  expect(doseScenarios({ kind: 'dose', of: e }, knobs)).toEqual(five)
  expect(doseScenarios({ kind: 'knockout', kinase: 'K1' }, knobs)).toEqual([])
})

const full: Scenario = {
  experiments: [{ kind: 'inhibit', kinase: 'K1', fraction: 0.1 + 0.2 }, { kind: 'inhibit', kinase: 'K2', fraction: 1, toff: 60 },
    { kind: 'inhibit', kinase: 'K2', fraction: 0.5, ton: 5, toff: NEVER }, { kind: 'knockout', kinase: 'K2' },
    { kind: 'knockdown', gene: 'P1', fraction: 0.5 }, { kind: 'remove', edge: 'atlas_w_K1__P1_S_5' },
    { kind: 'withdraw', kinase: 'K1', toff: 30, tau: 0 }, { kind: 'dose', of: { kind: 'knockdown', gene: 'P2', fraction: 0.5 } },
    { kind: 'd5' }],
  params: { tf_scale: 1.5, A_P1: 0.001 },
}

describe('share links', () => {
  it('encode/decode round-trips', () => {
    expect(decode(encode(full), knobs)).toEqual({ scenario: full, dropped: [] })
    // through the hash router's query string
    const x = new URLSearchParams(new URLSearchParams({ x: encode(full) }).toString()).get('x')!
    expect(decode(x, knobs).scenario).toEqual(full)
    expect(decode(encode(none), knobs)).toEqual({ scenario: none, dropped: [] })
    expect(decode('', knobs)).toEqual({ scenario: none, dropped: [] })
  })

  it('scenarioKey: params sorted by id, experiments in order', () => {
    const a: Scenario = { experiments: full.experiments, params: { A_P1: 0.001, tf_scale: 1.5 } }
    expect(scenarioKey(a)).toBe(scenarioKey(full))
    expect(scenarioKey({ ...a, experiments: [...a.experiments].reverse() })).not.toBe(scenarioKey(a))
    expect(scenarioKey(run({ kind: 'inhibit', kinase: 'K1', fraction: 0.1 + 0.2 }))).toContain('0.30000000000000004')
  })

  it('decode drops unknown ids, out-of-range and non-finite values, and names each in dropped', () => {
    const bad: [string, RegExp][] = [
      ['["set","nobody",1]', /nobody.*not a parameter/],
      ['["set","B_P1",1]', /B_P1.*no fitted value/],
      ['["set","A_P1",11]', /A_P1.*11.*outside/],
      ['["set","ck_K1",1e999]', /ck_K1.*finite/],
      ['["set","ck_K2","2"]', /ck_K2.*finite/],
      ['["inhibit","K9",0.5]', /K9/],
      ['["inhibit","K1",1.5]', /K1.*1\.5.*outside/],
      ['["inhibit","K1",0.5,-1]', /K1.*-1/],
      ['["inhibit","K1",0.5,10,10]', /K1.*ends/],
      ['["inhibit","K1",0.5,0,1e999]', /K1.*finite/],
      ['["knockout","K3"]', /K3/],
      ['["knockdown","P3",0.5]', /P3/],
      ['["knockdown","P1",-0.1]', /P1.*-0\.1.*outside/],
      ['["remove","atlas_w_x"]', /atlas_w_x/],
      ['["withdraw","K1",30]', /withdraw K1.*number of values/],
      ['["withdraw","K1",30,-2]', /K1.*-2/],
      ['["dose",["knockout","K1"]]', /dose/],
      ['["dose",["dose",["d5"]]]', /dose/],
      ['["dose",["inhibit","K9",0.5]]', /K9/],
      ['["launch","K1"]', /launch/],
      ['["d5",1]', /d5/],
      ['"d5"', /not a change/],
    ]
    const got = decode(`[${bad.map(([t]) => t).join(',')},["knockout","K1"]]`, knobs)
    expect(got.scenario).toEqual(run({ kind: 'knockout', kinase: 'K1' }))
    expect(got.dropped).toHaveLength(bad.length)
    bad.forEach(([, words], i) => expect(got.dropped[i]).toMatch(words))
  })

  it('decode never throws on user text', () => {
    const deep = '['.repeat(200_000) + ']'.repeat(200_000)
    for (const text of ['not json', '{"a":1}', 'null', '7', '[[]]', '[null]', '[["set","__proto__",1]]', deep, `[["dose",${deep}]]`, `[["set",${deep},1]]`]) {
      const got = decode(text, knobs)
      expect(got.scenario).toEqual(none)
      expect(got.dropped.length).toBeGreaterThan(0)
    }
  })
})
