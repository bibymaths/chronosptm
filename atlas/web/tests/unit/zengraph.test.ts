// Zen mode's document (src/lib/zen/graph.ts) where the measured values have more than one condition, and where your
// change is on a time grid of its own. Every name and value is INVENTED.
import { describe, expect, it } from 'vitest'
import type { Knobs, SimResult } from '../../src/lib/engine/types'
import { buildGraph } from '../../src/lib/explore/graph'
import { replicateMeans, zenGraph, type ZenOptions } from '../../src/lib/zen/graph'

describe('the measured values of two conditions are never mixed (replicateMeans)', () => {
  // conditions A and B share replicate r1 and the time 30
  const points = [
    { t: 0, y: 1, replicate: 'r1', condition: 'A' }, { t: 30, y: 2, replicate: 'r1', condition: 'A' }, { t: 30, y: 4, replicate: 'r2', condition: 'A' },
    { t: 0, y: 10, replicate: 'r1', condition: 'B' }, { t: 30, y: 20, replicate: 'r1', condition: 'B' },
  ]

  it("the dashed ring is one condition's mean ± SD of its replicates, the first the card has; the label names it and the others", () => {
    const m = replicateMeans(points, 'measured')
    expect(m).toMatchObject({ t: [0, 30], y: [1, 3], sd: [null, Math.SQRT2], n: [1, 2] })
    expect(m.label).toBe('measured, condition A (Zen draws one condition a node: also measured, condition B), mean ± SD of its replicates at each time (computed by the atlas)')
    // the card's order: B first, B drawn
    expect(replicateMeans([...points.slice(3), ...points.slice(0, 3)], 'measured')).toMatchObject({ t: [0, 30], y: [10, 20], sd: [null, null], n: [1, 1] })
  })

  it('the words of the cards, where the atlas put the values on fold change, are said once; no SD, no mean in the words', () => {
    expect(replicateMeans(points, 'measured, as fold change from its log2 values (computed by the atlas)').label)
      .toBe('measured, as fold change from its log2 values, condition A (Zen draws one condition a node: also measured, condition B), and the mean ± SD of its replicates at each time (both computed by the atlas)')
    const one = points.filter((p) => p.replicate === 'r1')
    expect(replicateMeans(one, 'measured').label).toBe('measured, condition A (Zen draws one condition a node: also measured, condition B)')
    expect(replicateMeans(one, 'measured, as fold change from its log2 values (computed by the atlas)').label)
      .toBe('measured, as fold change from its log2 values, condition A (Zen draws one condition a node: also measured, condition B) (computed by the atlas)')
  })

  it('values with no condition stated are a condition of their own, named so; three conditions are listed', () => {
    const m = replicateMeans([{ t: 0, y: 1, replicate: null, condition: null }, { t: 0, y: 5, replicate: null, condition: 'B' }, { t: 0, y: 7, replicate: null, condition: 'C' }], 'measured')
    expect(m).toMatchObject({ t: [0], y: [1] })
    expect(m.label).toBe('measured, with no condition stated (Zen draws one condition a node: also measured, condition B and condition C)')
  })

  it('one condition (or none stated) is not named: the mean ± SD of its replicates, as before', () => {
    const a = points.filter((p) => p.condition === 'A')
    expect(replicateMeans(a, 'measured').label).toBe('measured, mean ± SD of the replicates at each time (computed by the atlas)')
    expect(replicateMeans(a.map((p) => ({ ...p, condition: null })), 'measured')).toEqual(replicateMeans(a, 'measured'))
  })
})

describe('each layer of Zen has its own index (zenGraph words)', () => {
  const knobs: Knobs = {
    parameters: [],
    kinases: [{ id: 'K1', label: null, ck: null, inh: null, ton: null, toff: null, pulse_toff: null, pulse_tau: null }],
    genes: [{ id: 'G1', label: null, A: null }],
    sites: [{ id: 'G1_S_1', gene: 'G1', label: 'S_1' }],
    edges: [{ kind: 'kinase-site', from: 'K1', to: 'G1_S_1', param: 'w1', value: 2 }],
    species: [{ sbml_id: 'Kt_K1', kind: 'kinase', entity_id: null }, { sbml_id: 'X_G1_S_1', kind: 'site', entity_id: null }],
    omitted: [], reaction_pairs: [], unpaired: [], t_end: 30, measured_times: [], time_unit: 'min',
    solver: { atol: null, rtol: null, max_steps: null, from: {} },
  }
  const graph = buildGraph(knobs)
  const SITE = 'site:G1_S_1'
  const result = (times: number[], v: number[]): SimResult => ({ times: Float64Array.from(times), series: new Map([['X_G1_S_1', Float64Array.from(v)]]), label: 'simulated by the atlas (sbmlsim-core 0.106.0)' })
  const fitted = result([0, 10, 20, 30], [1, 2, 4, 2])
  /** the words of a layer name the layer and the index they were asked at */
  const why = (_sbml: string, which: 'fitted' | 'changed', i: number) => `${which} ${i}`
  const OPTS: ZenOptions = { title: 'run-invented', subtitle: 'Inhibit K1 · 100 %', fittedFrom: 'simulated', timeUnit: 'min', why }

  it('your change on the same grid: the index of the document is its own', () => {
    const doc = zenGraph(graph, fitted, result([0, 10, 20, 30], [1, 1, 1, 1]), new Map(), OPTS)
    expect([0, 1, 2, 3].map((i) => doc.words!(SITE, 'series', i))).toEqual(['changed 0', 'changed 1', 'changed 2', 'changed 3'])
    expect(doc.words!(SITE, 'fitted', 2)).toBe('fitted 2')
  })

  it('your change on a grid of its own: its words at its own index of the same time, never at the index of as fitted', () => {
    // a point more, at t = 5: t = 10 is its index 2, t = 30 its index 4
    const doc = zenGraph(graph, fitted, result([0, 5, 10, 20, 30], [1, 1, 1, 1, 1]), new Map(), OPTS)
    expect([0, 1, 2, 3].map((i) => doc.words!(SITE, 'series', i))).toEqual(['changed 0', 'changed 2', 'changed 3', 'changed 4'])
    // as fitted keeps its own
    expect([0, 1, 2, 3].map((i) => doc.words!(SITE, 'fitted', i))).toEqual(['fitted 0', 'fitted 1', 'fitted 2', 'fitted 3'])
  })

  it('a time of the document between two of your change\'s: the words both have, else none; outside its times none', () => {
    // your change at 0, 15 and 25: t = 10 and 20 lie between two of its samples, t = 30 after its last
    const changed = result([0, 15, 25], [1, 1, 1])
    const doc = zenGraph(graph, fitted, changed, new Map(), OPTS)
    expect([0, 1, 2, 3].map((i) => doc.words!(SITE, 'series', i))).toEqual(['changed 0', null, null, null])
    const floor = zenGraph(graph, fitted, changed, new Map(), { ...OPTS, why: (_s, which, i) => (which === 'changed' && i < 2 ? 'at the floor' : null) })
    expect([0, 1, 2, 3].map((i) => floor.words!(SITE, 'series', i))).toEqual(['at the floor', 'at the floor', null, null])
  })
})
