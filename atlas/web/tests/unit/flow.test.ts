// Zen's Flow (src/lib/zen/flow.ts): σ as the viewer draws it. Missing is null, never 0.
import { describe, expect, it } from 'vitest'
import { DOTS_WORDS, dotShare, FLOW_FROM, sigmaView, tempo } from '../../src/lib/zen/flow'
import { SIGMA_LABEL, SIGMA_LEFT_OUT, type Sigma } from '../../src/lib/zen/sigma'

const S = (): Sigma => ({
  t: Float64Array.from([0, 1, 2]),
  total: Float64Array.from([2, NaN, 8]),
  perNode: new Map([
    ['R_A', Float64Array.from([1, NaN, 4])],
    ['Ptotal_A', Float64Array.from([1, 2, 4])],
  ]),
  nodeBound: new Map([['R_A', Uint8Array.from([0, 0, 1])], ['Ptotal_A', Uint8Array.from([0, 0, 0])]]),
  nodeMissing: new Map([['R_A', Uint16Array.from([0, 1, 0])], ['Ptotal_A', Uint16Array.from([0, 0, 0])]]),
  bound: Uint8Array.from([0, 0, 1]),
  missing: Uint16Array.from([0, 2, 0]),
  nPairs: 2,
  unit: 'k_B/min',
})

describe("Flow's dots and heartbeat", () => {
  it('a node\u2019s dots follow its term on the largest; a missing term draws none, never 0 dots', () => {
    expect(dotShare(2, 8)).toBe(0.25)
    expect(dotShare(8, 8)).toBe(1)
    expect(dotShare(0, 8)).toBe(0)
    expect(dotShare(null, 8)).toBeNull()
    expect(dotShare(NaN, 8)).toBeNull()
    expect(dotShare(1, 0)).toBeNull()
  })
  it('the tempo follows total σ on its largest, at rest where σ is missing', () => {
    expect(tempo(8, 8)).toBe(74)
    expect(tempo(4, 8)).toBe(44)
    expect(tempo(null, 8)).toBe(14)
  })
})

describe('σ for the viewer', () => {
  const nodes = [
    { key: 'mrna:A', sbml_id: 'R_A' },
    { key: 'protein:A', sbml_id: 'P_A' },
    { key: 'kinase:K', sbml_id: 'K_K' },
    { key: 'site:x', sbml_id: null },
  ]
  it('each network node gets its pair\u2019s term (the protein drawn as Ptotal), missing as null; nodes with no pair none', () => {
    const v = sigmaView(S(), nodes, 'simulated')
    expect(Object.keys(v.nodes).sort()).toEqual(['mrna:A', 'protein:A'])
    expect(v.nodes['mrna:A']).toEqual([1, null, 4])
    expect(v.total).toEqual([2, null, 8])
    expect(v.max).toBe(4)
    expect(v.maxTotal).toBe(8)
  })
  it('its words are sigma.ts\u2019s, and the legend names σ, what is left out and where it came from', () => {
    const v = sigmaView(S(), nodes, 'stored')
    expect(v.readout(0)).toBe('σ = 2 k_B/min')
    expect(v.readout(1)).toBe('missing')
    expect(v.readout(2)).toBe('σ ≥ 8 k_B/min')
    expect(v.over(1)).toBe('over 0 of 2 pairs')
    expect(v.card('mrna:A', 2)).toBe('σ ≥ 4 k_B/min (one-way, lower bound)')
    expect(v.card('mrna:A', 1)).toBe('missing')
    expect(v.card('kinase:K', 0)).toBeNull()
    expect(v.dots).toBe(DOTS_WORDS)
    expect(v.legend).toEqual([SIGMA_LABEL, SIGMA_LEFT_OUT, FLOW_FROM.stored])
  })
})
