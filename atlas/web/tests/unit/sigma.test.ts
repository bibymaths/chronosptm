// σ of Zen mode's Flow view (src/lib/zen/sigma.ts): the rule as sigmaTerm states it, the oracle, and what the page
// computes from the engine's fluxes with atlas-core's kernels: the same as the oracle on INVENTED fluxes, and the same
// bits as engine/sigma.json (atlas-build's native precompute) for the demo snapshot's runs, as fitted.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { AtlasCore, type Isa } from '../../src/lib/wasm/atlas-core'
import { Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import { closeEngine, ENGINE_LABEL, openModel, simulate, useHost } from '../../src/lib/engine/engine'
import type { Knobs, ModelHandle, SimResult } from '../../src/lib/engine/types'
import {
  SIGMA_LABEL, SIGMA_LEFT_OUT, sigma, sigmaNodeWords, sigmaOver, sigmaStored, sigmaTerm, sigmaUnit, sigmaWith, sigmaWords, zenNode,
  type FluxesFile, type Sigma, type SigmaFile,
} from '../../src/lib/zen/sigma'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const manifestPath = 'public/wasm/manifest.json'
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { modules: {} }
const mod = (isa: Isa) => manifest.modules[`atlas/atlas-core-${isa}.wasm`]
const ISAS: Isa[] = ['scalar', 'simd128', 'relaxed']
const have = ISAS.every((i) => mod(i) && !mod(i).missing)

async function core(isa: Isa) {
  const m = mod(isa)
  const b = new Uint8Array(readFileSync(`public/${m.path}`))
  expect(createHash('sha256').update(b).digest('hex')).toBe(m.sha256)
  return AtlasCore.create(b, isa)
}

const ATOL = 1e-8
const EPS = 2 ** -52

/** An INVENTED model: its pairs as knobs.json states them (node, then J⁺ and J⁻ at each time), the engine's result
 *  with their fluxes, and the rate units fluxes.json would state. */
function model(times: number[], pairs: [string | null, number[], number[]][], unit: string | null = '1/min') {
  const knobs = { reaction_pairs: pairs.map(([node], i) => ({ node, forward: `rx_make_${i}`, reverse: `rx_lose_${i}` })), unpaired: ['rx_phospho_decay_G1_S_1'] } as unknown as Knobs
  const fluxes = new Map<string, Float64Array>()
  pairs.forEach(([, f, r], i) => {
    fluxes.set(`rx_make_${i}`, Float64Array.from(f))
    fluxes.set(`rx_lose_${i}`, Float64Array.from(r))
  })
  const result: SimResult = { times: Float64Array.from(times), series: new Map(), fluxes, label: ENGINE_LABEL }
  const rates = { columns: ['time', ...fluxes.keys()], units: ['min', ...[...fluxes.keys()].map(() => unit)] }
  return { knobs, result, rates }
}

/** the kernels' term of one pair at one time (through sigma(): the node's term) */
function kernel(c: AtlasCore, jf: number, jr: number, atol = ATOL) {
  const { knobs, result, rates } = model([0], [['R_G1', [jf], [jr]]])
  const s = sigmaWith(c, result, knobs, atol, rates)
  return { value: s.perNode.get('R_G1')![0], bound: s.nodeBound.get('R_G1')![0] === 1, total: s.total[0] }
}

/** the kernel's term equals the oracle's: the same flag, the value within a few ulps (the oracle's Math.log against
 *  atlas-core's portable ln), missing as missing */
function agrees(c: AtlasCore, jf: number, jr: number, atol = ATOL) {
  const o = sigmaTerm(jf, jr, atol)
  const k = kernel(c, jf, jr, atol)
  expect(k.bound, `${jf}, ${jr}`).toBe(o.bound)
  if (o.value === null) expect(Number.isNaN(k.value), `${jf}, ${jr}`).toBe(true)
  else expect(Math.abs(k.value - o.value), `${jf}, ${jr}`).toBeLessThanOrEqual(8 * EPS * Math.abs(o.value))
  return o
}

/** seeded INVENTED numbers (mulberry32) */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe.skipIf(!have)('σ, opposite reactions paired', () => {
  let c: AtlasCore
  beforeAll(async () => {
    c = await core('relaxed')
  })

  it('exact term', () => {
    // both above atol: (J⁺ − J⁻) · ln(J⁺ / J⁻), at least 0 whichever is larger
    expect(sigmaTerm(2, 1, ATOL)).toEqual({ value: Math.LN2, bound: false })
    expect(sigmaTerm(1, 2, ATOL)).toEqual({ value: -1 * Math.log(0.5), bound: false })
    expect(sigmaTerm(3, 3, ATOL)).toEqual({ value: 0, bound: false })
    for (const [jf, jr] of [[2, 1], [1, 2], [3, 3], [0.37, 0.0021], [1e-6, 5e3]]) {
      const o = agrees(c, jf, jr)
      expect(o.value).toBeGreaterThanOrEqual(0)
    }
    // near equilibrium the oracle's ln of the rounded ratio is off by ε / (x − 1), relative; the kernel's is not: it
    // equals d · log1p(d / jr) (d exact there) within a few ulps
    for (const [jf, jr] of [[1.5, 1.5000001], [2 + 2 ** -40, 2], [0.7, 0.7 * (1 + 1e-12)]]) {
      const d = jf - jr
      const k = kernel(c, jf, jr)
      expect(k.bound).toBe(false)
      expect(Math.abs(k.value - d * Math.log1p(d / jr)), `${jf}, ${jr}`).toBeLessThanOrEqual(8 * EPS * k.value)
      expect(Math.abs(k.value - sigmaTerm(jf, jr, ATOL).value!)).toBeLessThanOrEqual((4 * EPS * k.value) / Math.abs(jf / jr - 1))
    }
  })

  it('one side at atol gives the bound and flags it', () => {
    // 2 (J⁺ − J⁻)² / (J⁺ + J⁻), from ln x ≥ 2(x − 1)/(x + 1); the side at or below atol keeps its value in it (atlas-core,
    // atlas/FORMAT.md), and a negative flux there counts as 0: the bound is then twice the other side
    expect(sigmaTerm(3, ATOL, ATOL)).toEqual({ value: (2 * (3 - ATOL) ** 2) / (3 + ATOL), bound: true })
    expect(sigmaTerm(ATOL / 2, 3, ATOL)).toEqual({ value: (2 * (ATOL / 2 - 3) ** 2) / (ATOL / 2 + 3), bound: true })
    expect(sigmaTerm(0, 0.25, ATOL)).toEqual({ value: 0.5, bound: true })
    expect(sigmaTerm(2, -1e-9, ATOL)).toEqual({ value: 4, bound: true })
    expect(sigmaTerm(-0, 2, ATOL)).toEqual({ value: 4, bound: true })
    for (const [jf, jr] of [[3, ATOL], [ATOL / 2, 3], [0, 0.25], [2, -1e-9], [-0, 2], [2e-7, -5], [7.5, 1e-300]]) expect(agrees(c, jf, jr).bound).toBe(true)
    // the total of a time with a bound is a lower bound too
    const { knobs, result, rates } = model([0], [['R_G1', [2], [1]], ['X_G1_S_1', [3], [ATOL]]])
    const s = sigmaWith(c, result, knobs, ATOL, rates)
    expect(Array.from(s.bound)).toEqual([1])
    expect(Array.from(s.nodeBound.get('R_G1')!)).toEqual([0])
    expect(Array.from(s.nodeBound.get('X_G1_S_1')!)).toEqual([1])
  })

  it('both at atol give 0', () => {
    for (const [jf, jr] of [[ATOL, ATOL], [0, 0], [ATOL / 3, ATOL / 7], [-1e-9, ATOL], [-2, -3]]) {
      expect(sigmaTerm(jf, jr, ATOL)).toEqual({ value: 0, bound: false })
      const k = kernel(c, jf, jr)
      expect([k.value, k.bound, k.total]).toEqual([0, false, 0])
    }
  })

  it('a hair above atol is exact and finite', () => {
    const hair = ATOL * (1 + EPS)
    expect(hair).toBeGreaterThan(ATOL)
    for (const [jf, jr] of [[hair, 2], [5, hair], [hair, hair], [hair, ATOL * 3]]) {
      const o = agrees(c, jf, jr)
      expect(o.bound).toBe(false)
      expect(Number.isFinite(o.value!)).toBe(true)
      expect(Number.isFinite(kernel(c, jf, jr).value)).toBe(true)
    }
    expect(sigmaTerm(hair, hair, ATOL).value).toBe(0)
  })

  it('a non-finite flux makes the term missing, not 0', () => {
    for (const [jf, jr] of [[NaN, 1], [1, NaN], [Infinity, 1], [1, -Infinity], [NaN, 0], [Infinity, Infinity]]) {
      expect(sigmaTerm(jf, jr, ATOL)).toEqual({ value: null, bound: false })
      agrees(c, jf, jr)
    }
    // a reaction the simulation did not report is missing too, and a result without fluxes (stored trajectories) has
    // every term missing
    const { knobs, result, rates } = model([0, 1], [['R_G1', [2, 2], [1, 1]], ['P_G1', [NaN, 3], [1, 1]]])
    result.fluxes!.delete('rx_lose_0')
    const s = sigmaWith(c, result, knobs, ATOL, rates)
    expect(Array.from(s.missing)).toEqual([2, 1])
    expect(Number.isNaN(s.perNode.get('R_G1')![1])).toBe(true)
    expect(Math.abs(s.total[1] - 2 * Math.log(3))).toBeLessThanOrEqual(8 * EPS * s.total[1])
    const stored = sigmaWith(c, { times: result.times, series: new Map(), label: 'as fitted, stored trajectories' }, knobs, ATOL, rates)
    expect(Array.from(stored.missing)).toEqual([2, 2])
    expect(Array.from(stored.total).every(Number.isNaN)).toBe(true)
  })

  it('the bound never exceeds the exact term', () => {
    const r = rng(11)
    let near = 0
    for (let i = 0; i < 20000; i++) {
      const jf = Math.exp(Math.log(1e-9) + r() * Math.log(1e15))
      // a ratio anywhere, or within 10⁻³ … 10⁻¹² of 1
      const jr = r() < 0.5 ? Math.exp(Math.log(1e-9) + r() * Math.log(1e15)) : jf * (1 + (r() - 0.5) * 10 ** -(3 + 9 * r()))
      // equal rates are both at an atol of their value: 0, no bound to compare
      if (jf === jr) continue
      const x = jf / jr
      const exact = (jf - jr) * Math.log(x)
      const bound = (2 * (jf - jr) ** 2) / (jf + jr)
      // ln x ≥ 2(x − 1)/(x + 1), checked where the difference, (x − 1)³/12 and more, is far above the oracle's rounding
      if (Math.abs(x - 1) > 1e-3) expect(bound, `${jf}, ${jr}`).toBeLessThanOrEqual(exact)
      else near++
      // the kernels' bound (one side taken as at atol) never exceeds their exact term (atol 0), near 1 too
      const b = kernel(c, jf, jr, Math.min(jf, jr))
      const e = kernel(c, jf, jr, 0)
      expect([b.bound, e.bound]).toEqual([true, false])
      expect(b.value, `${jf}, ${jr}`).toBeLessThanOrEqual(e.value)
    }
    expect(near).toBeGreaterThan(5000)
  })

  it('unit is k_B/min when every paired rate is in 1/min and null otherwise', () => {
    const pairs = [{ node: 'R_G1', forward: 'rx_a', reverse: 'rx_b' }, { node: 'X_G1_S_1', forward: 'rx_c', reverse: 'rx_d' }]
    const rates = (units: (string | null)[], columns = ['time', 'rx_a', 'rx_b', 'rx_c', 'rx_d', 'rx_e']) => ({ columns, units: ['min', ...units] })
    // an unpaired reaction's unit does not count
    expect(sigmaUnit(pairs, rates(['1/min', '1/min', '1/min', '1/min', '1/s']))).toBe('k_B/min')
    // disagreeing, not stated (null or blank), a paired reaction fluxes.json does not report, no pair, no fluxes.json
    expect(sigmaUnit(pairs, rates(['1/min', '1/min', '1/s', '1/min', '1/min']))).toBeNull()
    expect(sigmaUnit(pairs, rates(['1/min', null, '1/min', '1/min', '1/min']))).toBeNull()
    expect(sigmaUnit(pairs, rates(['1/min', '1/min', ' ', '1/min', '1/min']))).toBeNull()
    expect(sigmaUnit(pairs, rates(['1/min', '1/min', '1/min'], ['time', 'rx_a', 'rx_b', 'rx_c']))).toBeNull()
    expect(sigmaUnit([], rates(['1/min', '1/min', '1/min', '1/min', '1/min']))).toBeNull()
    expect(sigmaUnit(pairs, null)).toBeNull()
    // k_B times the rate unit, as atlas-build writes it in sigma.json (atlas/FORMAT.md)
    expect(sigmaUnit(pairs, rates(['1/s', '1/s', '1/s', '1/s', null]))).toBe('k_B/s')
    // sigma() states it
    const m = model([0], [['R_G1', [2], [1]]])
    expect(sigmaWith(c, m.result, m.knobs, ATOL, m.rates).unit).toBe('k_B/min')
    const s = model([0], [['R_G1', [2], [1]]], null)
    expect(sigmaWith(c, s.result, s.knobs, ATOL, s.rates).unit).toBeNull()
  })

  it('all terms missing at a time gives a missing total, never 0', () => {
    // three times: nothing missing, one of two terms missing, both missing
    const { knobs, result, rates } = model([0, 1, 2], [['R_G1', [2, 2, NaN], [1, 1, 1]], ['P_G1', [3, NaN, 1], [ATOL, 1, Infinity]]])
    const s = sigmaWith(c, result, knobs, ATOL, rates)
    expect(s.nPairs).toBe(2)
    expect(Array.from(s.missing)).toEqual([0, 1, 2])
    expect(Array.from(s.bound)).toEqual([1, 1, 0])
    // the term present, never the missing one as 0
    expect(s.total[1]).toBe(s.perNode.get('R_G1')![1])
    expect(Math.abs(s.total[1] - Math.LN2)).toBeLessThanOrEqual(8 * EPS)
    expect(Number.isNaN(s.total[2])).toBe(true)
    expect(sigmaWords(s, 2)).toBe('missing')
    expect(sigmaWords(s, 1)).toBe('σ ≥ 0.693 k_B/min (1 term missing)')
    expect(sigmaOver(s, 1)).toBe('over 1 of 2 pairs')
    expect(sigmaOver(s, 2)).toBe('over 0 of 2 pairs')
    // no pair at all: no σ (sigma.json's null), never 0
    const none = model([0, 1], [])
    const z = sigmaWith(c, none.result, none.knobs, ATOL, none.rates)
    expect(Array.from(z.total).every(Number.isNaN)).toBe(true)
    expect([sigmaWords(z, 0), z.unit, z.perNode.size]).toEqual(['missing', null, 0])
  })

  it('a term or a total too large for a float64 is missing, counted, and said so', () => {
    // J⁺ = 1e300 against J⁻ = 1e-10 (both above an atol of 1e-12): the ratio is ∞, and the term would be. It is
    // missing, as a rate that is not finite makes it, and counted, never a null with nothing missing
    expect(sigmaTerm(1e300, 1e-10, 1e-12)).toEqual({ value: null, bound: false })
    expect(sigmaTerm(Number.MAX_VALUE, 0, ATOL)).toEqual({ value: null, bound: false })
    for (const [jf, jr, atol] of [[1e300, 1e-10, 1e-12], [1e-10, Number.MAX_VALUE, ATOL], [Number.MAX_VALUE, 0, ATOL], [1e-300, 1e300, 0]]) {
      agrees(c, jf, jr, atol)
      expect(kernel(c, jf, jr, atol).bound).toBe(false)
    }
    // three times of two pairs (INVENTED rates): A overflows at t = 0; at t = 1 both terms are about 1e308, finite,
    // and their sum is not; at t = 2 nothing is out of range. A node with both pairs on it sums them by the total's rule
    const far = 1e306 * Math.exp(-100)
    const { knobs, result, rates } = model([0, 1, 2], [['R_G1', [1e308, 1e306, 2], [1e-7, far, 1]], ['X_G1_S_1', [2, 1e306, 3], [1, far, 1]]])
    const s = sigmaWith(c, result, knobs, ATOL, rates)
    expect(Array.from(s.missing)).toEqual([1, 0, 0])
    expect(Number.isNaN(s.perNode.get('R_G1')![0])).toBe(true)
    expect(s.total[0]).toBe(s.perNode.get('X_G1_S_1')![0])
    expect(sigmaWords(s, 0)).toBe('σ ≥ 0.693 k_B/min (1 term missing)')
    // too large to add up: no total, no bound, nothing missing, and the words say why
    for (const node of ['R_G1', 'X_G1_S_1']) expect(s.perNode.get(node)![1]).toBeGreaterThan(1e307)
    expect([Number.isNaN(s.total[1]), s.bound[1], s.missing[1]]).toEqual([true, 0, 0])
    expect(sigmaWords(s, 1)).toBe('σ missing (too large to add up)')
    expect(sigmaWords(s, 2)).toMatch(/^σ = /)
    // every term missing, or no pair, still reads "missing"
    const none = model([0], [['R_G1', [NaN], [1]]])
    expect(sigmaWords(sigmaWith(c, none.result, none.knobs, ATOL, none.rates), 0)).toBe('missing')
    // two pairs on one node whose sum is too large: the node's term is missing, not a bound, nothing counted
    const one = model([0], [['R_G1', [1e306], [far]], ['R_G1', [1e306], [far]]])
    const o = sigmaWith(c, one.result, one.knobs, ATOL, one.rates)
    expect([Number.isNaN(o.perNode.get('R_G1')![0]), o.nodeBound.get('R_G1')![0], o.nodeMissing.get('R_G1')![0]]).toEqual([true, 0, 0])
    expect(sigmaNodeWords(o, 'R_G1', 0)).toBe('missing')
    // sigma.json of the same σ (null where missing) reads back the same, in the same words
    const json = (v: number) => (Number.isFinite(v) ? v : null)
    const file: SigmaFile = {
      format: 'chronosptm-atlas-sigma/1', label: SIGMA_LABEL, unit: s.unit, isa: 'relaxed', atol: ATOL, fluxes: 'fitted-fluxes.f64',
      t: Array.from(s.t, json), total: Array.from(s.total, json), bound: Array.from(s.bound, (b) => b === 1), missing: Array.from(s.missing), n_pairs: 2,
      nodes: knobs.reaction_pairs!.map((p) => ({ ...p, value: Array.from(s.perNode.get(p.node!)!, json), bound: Array.from(s.nodeBound.get(p.node!)!, (b) => b === 1) })),
      unpaired: [],
    }
    const stored = sigmaStored(file)
    expect(stored).toEqual(s)
    expect([0, 1, 2].map((i) => sigmaWords(stored, i))).toEqual([0, 1, 2].map((i) => sigmaWords(s, i)))
  })

  it('a non-finite total from a module of before the overflow fix is missing, never Infinity', () => {
    // an ABI-5 atlas-core of before fix 7, as a mix of two versions' files may give: its sum can be ±Infinity
    const { knobs, result, rates } = model([0, 1, 2], [['R_G1', [2, 2, 2], [1, 1, 1]]])
    const old = {
      sigmaTerms: (jf: Float64Array) => ({ value: Float64Array.from(jf, () => Infinity), bound: new Uint8Array(jf.length) }),
      sigmaTotal: () => ({ total: Float64Array.of(Infinity, -Infinity, 0.5), bound: new Uint8Array(3), missing: new Uint32Array(3) }),
    } as unknown as AtlasCore
    const s = sigmaWith(old, result, knobs, ATOL, rates)
    expect([...s.total]).toEqual([NaN, NaN, 0.5])
    expect(sigmaWords(s, 0)).not.toMatch(/Infinity/)
  })

    it('makes the views of a pair once, not once per time', () => {
    const times = Array.from({ length: 200 }, (_, i) => i)
    const { knobs, result, rates } = model(times, [['R_G1', times.map((t) => 2 + t), times.map(() => 1)], ['R_G1', times.map(() => 3), times.map(() => 1)]])
    const f = vi.spyOn(Float64Array.prototype, 'subarray')
    const u = vi.spyOn(Uint8Array.prototype, 'subarray')
    try {
      sigmaWith(c, result, knobs, ATOL, rates)
      // two pairs: a value view and a bound view each
      expect(f.mock.calls.length + u.mock.calls.length).toBeLessThanOrEqual(8)
    } finally {
      f.mockRestore()
      u.mockRestore()
    }
  })

  it('P_<G> maps to Ptotal_<G>', () => {
    expect(zenNode('P_G1')).toBe('Ptotal_G1')
    expect(['R_G1', 'X_G1_S_1', 'Ptotal_G1', 'TFD_G2', 'K_K1'].map(zenNode)).toEqual(['R_G1', 'X_G1_S_1', 'Ptotal_G1', 'TFD_G2', 'K_K1'])
    // a pair with no node counts in the total and is drawn on no node; two pairs on one node are its sum
    const { knobs, result, rates } = model([0], [['P_G1', [2], [1]], [null, [3], [1]], ['X_G1_S_1', [5], [1]], ['X_G1_S_1', [4], [-1]]])
    const s = sigmaWith(c, result, knobs, ATOL, rates)
    expect([...s.perNode.keys()]).toEqual(['Ptotal_G1', 'X_G1_S_1'])
    expect(s.perNode.get('Ptotal_G1')![0]).toBe(Math.LN2)
    expect(s.perNode.get('X_G1_S_1')![0]).toBe(kernel(c, 5, 1).value + kernel(c, 4, -1).value)
    expect(Array.from(s.nodeBound.get('X_G1_S_1')!)).toEqual([1])
    expect(s.total[0]).toBeCloseTo(Math.LN2 + 2 * Math.log(3) + 4 * Math.log(5) + 8, 12)
    expect(sigmaNodeWords(s, 'P_G1', 0)).toBeNull()
  })

  it('says σ in words', () => {
    expect(SIGMA_LABEL).toBe('σ, opposite reactions paired (computed by the atlas)')
    expect(SIGMA_LEFT_OUT).toBe('phospho-decay left out')
    const { knobs, result, rates } = model([0, 1, 2], [['R_G1', [2, 2, 2], [1, 1, NaN]], ['X_G1_S_1', [3, 0, 2], [3, 0.25, 1]], ['P_G1', [1 + 4.4e-10, 1, 1], [1, 1, 1]]])
    const s = sigmaWith(c, result, knobs, ATOL, rates)
    expect([0, 1, 2].map((i) => sigmaWords(s, i))).toEqual(['σ = 0.693 k_B/min', 'σ ≥ 1.19 k_B/min', 'σ ≥ 0.693 k_B/min (1 term missing)'])
    expect([0, 1, 2].map((i) => sigmaOver(s, i))).toEqual(['over 3 of 3 pairs', 'over 3 of 3 pairs', 'over 2 of 3 pairs'])
    expect([0, 1, 2].map((i) => sigmaNodeWords(s, 'X_G1_S_1', i))).toEqual(['σ = 0 k_B/min', 'σ ≥ 0.5 k_B/min (one-way, lower bound)', 'σ = 0.693 k_B/min'])
    expect(sigmaNodeWords(s, 'R_G1', 2)).toBe('missing')
    // a small term in exponent form with the minus sign; a node with no pair has no words
    expect(sigmaNodeWords(s, 'Ptotal_G1', 0)).toMatch(/^σ = 1\.94e−19 k_B\/min$/)
    expect(sigmaNodeWords(s, 'K_K1', 0)).toBeNull()
    // the unit not stated: in the model's units
    const u = model([0, 1], [['R_G1', [2, 2], [1, NaN]], ['P_G1', [2, 2], [1, 1]]], null)
    const n = sigmaWith(c, u.result, u.knobs, ATOL, u.rates)
    expect([sigmaWords(n, 0), sigmaWords(n, 1)]).toEqual(["σ = 1.39 in the model's units", "σ ≥ 0.693 in the model's units (1 term missing)"])
    expect(sigmaNodeWords(n, 'R_G1', 0)).toBe("σ = 0.693 in the model's units")
    const many = model([0], [['R_G1', [NaN], [1]], ['P_G1', [NaN], [1]], ['X_G1_S_1', [2], [1]]])
    expect(sigmaWords(sigmaWith(c, many.result, many.knobs, ATOL, many.rates), 0)).toBe('σ ≥ 0.693 k_B/min (2 terms missing)')
  })
})

/** the as-fitted fluxes gather stored from the parity simulation (fitted-fluxes.f64), as a result at their times */
function storedFluxes(engine: string, fluxes: FluxesFile): SimResult {
  const buf = readFileSync(join(engine, fluxes.file))
  const data = new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
  const width = fluxes.columns.length
  const column = (c: number) => Float64Array.from({ length: fluxes.rows }, (_, r) => data[r * width + c])
  return { times: column(0), series: new Map(), fluxes: new Map(fluxes.columns.slice(1).map((id, i) => [id, column(i + 1)])), label: ENGINE_LABEL }
}

const json = (v: number) => (Number.isFinite(v) ? v : null)

describe.skipIf(!have || !haveSnapshot)('σ of the demo snapshot', () => {
  const runs: string[] = haveSnapshot ? JSON.parse(readFileSync(join(SNAPSHOT, 'runs/runs.json'), 'utf8')).runs.map((r: { run_id: string }) => r.run_id) : []
  const read = (run: string) => {
    const engine = join(SNAPSHOT, 'runs', run, 'engine')
    if (!existsSync(join(engine, 'sigma.json'))) return null
    const at = <T,>(name: string): T => JSON.parse(readFileSync(join(engine, name), 'utf8'))
    return { engine, knobs: at<Knobs>('knobs.json'), fluxes: at<FluxesFile>('fluxes.json'), file: at<SigmaFile>('sigma.json') }
  }

  it('sigma() equals engine/sigma.json at the stored times bit for bit (as fitted)', async () => {
    vi.stubGlobal('fetch', folderFetcher('public'))
    try {
      let checked = 0
      for (const run of runs) {
        const r = read(run)
        if (!r) continue
        const { engine, knobs, fluxes, file } = r
        const result = storedFluxes(engine, fluxes)
        // fluxes.json's atol, the parity simulation's (knobs.json's solver atol can be null)
        expect(file.atol).toBe(fluxes.atol)
        const page = await sigma(result, knobs, fluxes.atol, fluxes)
        for (const isa of ISAS) {
          const s = sigmaWith(await core(isa), result, knobs, fluxes.atol, fluxes)
          // JSON.parse reads the shortest repr serde_json wrote exactly: equal numbers are equal bits
          expect(Array.from(s.t, json), `${run} ${isa}`).toEqual(file.t)
          expect(Array.from(s.total, json), `${run} ${isa}`).toEqual(file.total)
          expect(Array.from(s.bound, (b) => b === 1)).toEqual(file.bound)
          expect(Array.from(s.missing)).toEqual(file.missing)
          expect([s.unit, s.nPairs]).toEqual([file.unit, file.n_pairs])
          for (const n of file.nodes) {
            expect(Array.from(s.perNode.get(zenNode(n.node!))!, json), `${run} ${isa} ${n.node}`).toEqual(n.value)
            expect(Array.from(s.nodeBound.get(zenNode(n.node!))!, (b) => b === 1)).toEqual(n.bound)
          }
          // the stored σ, where the engine cannot run, has the same shape and the same numbers
          expect(sigmaStored(file)).toEqual(s)
          // and the page's one atlas-core instance computes the same
          expect(page).toEqual(s)
        }
        // the Zen nodes: Ptotal_<G> for the protein's pair, each one a species of knobs.json
        const species = new Set(knobs.species.map((x) => x.sbml_id))
        const nodes = [...sigmaStored(file).perNode.keys()]
        expect(nodes.filter((n) => !species.has(n))).toEqual([])
        expect(nodes).toContain('Ptotal_P10001')
        expect(file.unit).toBe('k_B/min')
        expect(file.unpaired.every((id) => id.startsWith('rx_phospho_decay_'))).toBe(true)
        checked++
      }
      expect(checked).toBeGreaterThan(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a sigma.json of another format is refused', () => {
    const r = read(runs.find((run) => read(run))!)!
    expect(() => sigmaStored({ ...r.file, format: 'chronosptm-atlas-sigma/2' })).toThrow(/chronosptm-atlas-sigma\/1/)
    expect(() => sigmaStored({ ...r.file, total: r.file.total.slice(1) })).toThrow(/times/)
  })

  describe('on the engine', () => {
    const RUN = 'run-open-1'
    let h: ModelHandle
    beforeAll(async () => {
      const fileFetcher = async (url: string) => {
        const path = fileURLToPath(url)
        return existsSync(path) ? new Response(new Uint8Array(readFileSync(path)) as BodyInit) : new Response('not found', { status: 404 })
      }
      useHost({ base: pathToFileURL(resolve('public')).href + '/', fetcher: fileFetcher, createWorker: (url) => new Worker(url), workers: 2 })
      const atlas = new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))
      h = (await openModel(RUN, atlas)) as ModelHandle
    })
    afterAll(() => closeEngine())

    it('σ of the fitted simulation, on its grid, is the stored σ at the stored times', async () => {
      const { knobs, fluxes, file } = read(RUN)!
      const r = await simulate(h, { experiments: [], params: {} })
      if (!('times' in r)) throw new Error(r.message)
      const s: Sigma = sigmaWith(await core('scalar'), r, knobs, fluxes.atol, fluxes)
      expect(s.t).toEqual(r.times)
      expect(s.total.length).toBe(r.times.length)
      expect(Array.from(s.missing).every((m) => m === 0)).toBe(true)
      // the engine's fluxes can differ from the stored ones by an ulp (another output grid; engine.test.ts), so σ is
      // held to 10⁻¹² of the stored total, the total and each node's term (on this fixture they are equal)
      const times = Array.from(r.times)
      file.t.forEach((t, k) => {
        const i = times.indexOf(t!)
        expect(i).toBeGreaterThanOrEqual(0)
        expect(Math.abs(s.total[i] - file.total[k]!), `t = ${t}`).toBeLessThanOrEqual(1e-12 * file.total[k]!)
        for (const n of file.nodes) expect(Math.abs(s.perNode.get(zenNode(n.node!))![i] - n.value[k]!), `${n.node} at t = ${t}`).toBeLessThanOrEqual(1e-12 * file.total[k]!)
        expect(s.bound[i]).toBe(file.bound[k] ? 1 : 0)
      })
    })
  })
})
