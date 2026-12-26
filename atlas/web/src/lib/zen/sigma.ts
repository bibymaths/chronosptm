// Zen mode's Flow view: the entropy production rate σ (the spec's "Flow: the entropy production rate σ";
// atlas/FORMAT.md "Entropy production rate σ"), COMPUTED BY THE ATLAS. The atlas reads every reaction of the models as
// one-way (PhosKinTime may mark a site's phosphorylation reversible; the atlas does not read that flag), so
// opposite reactions are paired as each other's reverse (knobs.json reaction_pairs, found by the gather by opposite
// net stoichiometry: atlas/build/engine.py pairs), and
//
//   σ = Σ over the pairs of (J⁺ − J⁻) · ln(J⁺ / J⁻)
//
// the form Rao and Esposito 2016 (eq. 55) give for reversible elementary mass-action reactions, applied here to the
// opposite pairs (docs/atlas/index.md "Definition" and "Pairs")
//
// with J⁺ the rate of a pair's forward reaction and J⁻ that of its reverse: the engine's fluxes (SimResult.fluxes) on
// the simulated grid. Phospho-decay has no opposite and is left out (knobs.json unpaired). A term whose one side is at
// or below the solver's atol is the guaranteed lower bound 2 (J⁺ − J⁻)² / (J⁺ + J⁻) (ln x ≥ 2(x − 1)/(x + 1)), marked
// "≥"; with both there it is 0; a flux that is not finite makes it missing, never 0, and so does a term too large for
// a float64 (sigmaTerm states the rule). A total whose terms add up to more than a float64 holds is missing too.
//
// The terms and their sums are atlas-core's sigma_terms and sigma_total (wasm/atlas-core.ts), the kernels atlas-build
// ran natively for engine/sigma.json: the same bits for the same fluxes. sigmaTerm is the rule in TypeScript, the
// tests' oracle, and never on the page's path. Where the engine cannot run, sigmaStored reads engine/sigma.json (as
// fitted, at the parity simulation's times) into the same shape; the two are never mixed on one grid.
import type { Knobs, ReactionPair, SimResult } from '../engine/types'
import { atlasCore, type AtlasCore } from '../wasm/atlas-core'

/** σ's label, word for word (the legend's, and sigma.json's) */
export const SIGMA_LABEL = 'σ, opposite reactions paired (computed by the atlas)'
/** what the legend says of the reactions σ leaves out */
export const SIGMA_LEFT_OUT = 'phospho-decay left out'
/** the readout's words where σ's unit is not given */
export const IN_MODEL_UNITS = "in the model's units"
/** the format of engine/sigma.json */
export const SIGMA_FORMAT = 'chronosptm-atlas-sigma/1'

/** runs/<run_id>/engine/fluxes.json (atlas/FORMAT.md): the reaction rates of the parity simulation */
export interface FluxesFile {
  format: string
  kind: string
  file: string
  columns: string[]
  /** each column's unit (model.json's); null where the model states none */
  units: (string | null)[]
  rows: number
  /** the parity simulation's absolute tolerance: σ's atol */
  atol: number
  rtol: number
}

/** runs/<run_id>/engine/sigma.json (atlas/FORMAT.md), written by atlas-build precompute; null is missing */
export interface SigmaFile {
  format: string
  label: string
  unit: string | null
  isa: string
  atol: number
  fluxes: string
  t: (number | null)[]
  total: (number | null)[]
  bound: boolean[]
  missing: number[]
  n_pairs: number
  nodes: { node: string | null; forward: string; reverse: string; value: (number | null)[]; bound: boolean[] }[]
  unpaired: string[]
}

/** The rate units σ's unit is taken from: fluxes.json's columns and their units. */
export type RateUnits = Pick<FluxesFile, 'columns' | 'units'>

/**
 * σ at each time `t`. NaN is missing, never 0: `total[i]` is NaN only where σ at that time is missing, which is when
 * every term of the time is missing (`missing[i]` = `nPairs`) or the model has no pair at all (the readout says
 * "missing"), or where the terms present add up to more than a float64 holds (`missing[i]` < `nPairs`; "σ missing (too
 * large to add up)"). A term too large for a float64 is itself missing, and counted in `missing`. Where some terms are
 * missing, `total[i]` is the sum of the others (each term is ≥ 0, so a lower bound: "σ ≥ … (n terms missing)").
 * `bound[i]` is 1 where the total is a lower bound: a term is a bound, or some (not all) terms are missing; at a time
 * with no total, whichever of the three reasons, it is 0 (the kernel's flag), as in sigma.json.
 */
export interface Sigma {
  t: Float64Array
  total: Float64Array
  /** by Zen node (zenNode of the pair's node), its term at each time; NaN where missing. A pair with no node counts in
   *  the total only; two pairs on one node are their sum, by the total's rules (a sum too large is missing, not a
   *  bound). */
  perNode: Map<string, Float64Array>
  /** by Zen node, 1 where its term is a lower bound (one side at or below atol, or, for a node with several pairs,
   *  one of them missing) */
  nodeBound: Map<string, Uint8Array>
  /** by Zen node, how many of its terms are missing at each time */
  nodeMissing: Map<string, Uint16Array>
  bound: Uint8Array
  /** how many terms are missing at each time */
  missing: Uint16Array
  /** the pairs of the model */
  nPairs: number
  /** k_B times the reactions' rate unit ("k_B/min"); null where it is not given ("in the model's units") */
  unit: string | null
}

/**
 * The rule of one pair's term, J⁺ = jf and J⁻ = jr, with the solver's absolute tolerance atol (the tests' oracle; the
 * page runs atlas-core's sigma_terms, which follows it):
 * - either flux not finite: missing (`value` null), never 0;
 * - both above atol: the exact term (jf − jr) · ln(jf / jr);
 * - exactly one at or below atol (its log is not resolved): the lower bound 2 (jf − jr)² / (jf + jr), `bound` true;
 *   that side enters it as it is, a negative flux (no rate of a one-way reaction) as 0;
 * - both at or below atol: 0;
 * - a term that comes out not finite (too large for a float64: rates near 10³⁰⁸, or 10³⁰⁸ apart): missing too.
 */
export function sigmaTerm(jf: number, jr: number, atol: number): { value: number | null; bound: boolean } {
  if (!Number.isFinite(jf) || !Number.isFinite(jr)) return { value: null, bound: false }
  const f = jf > 0 ? jf : 0
  const r = jr > 0 ? jr : 0
  const t =
    f > atol && r > atol ? { value: (f - r) * Math.log(f / r), bound: false }
    : f <= atol && r <= atol ? { value: 0, bound: false }
    : { value: (2 * (f - r) ** 2) / (f + r), bound: true }
  return Number.isFinite(t.value) ? t : { value: null, bound: false }
}

/** The Zen node of a pair's node: translation's pair is on P_<G>, the free protein, and Zen draws the protein as
 *  Ptotal_<G>; every other node is itself. Only the label changes, not which reaction is J⁺. */
export function zenNode(node: string): string {
  return node.startsWith('P_') ? `Ptotal_${node.slice(2)}` : node
}

/** σ's unit: k_B times the rate unit every paired reaction states in fluxes.json, "k_B/min" for 1/min ("k_B/<x>" for
 *  1/<x>, "k_B·<unit>" otherwise, as atlas-build writes sigma.json); null when two disagree, one states none or is not
 *  reported, or there is no pair: a unit is never invented. */
export function sigmaUnit(pairs: readonly ReactionPair[], rates: RateUnits | null): string | null {
  if (!rates || !pairs.length) return null
  const of = (id: string) => {
    const u = rates.units[rates.columns.indexOf(id)]
    return typeof u === 'string' && u.trim() ? u : null
  }
  const units = pairs.flatMap((p) => [of(p.forward), of(p.reverse)])
  const first = units[0]
  if (first === null || units.some((u) => u !== first)) return null
  return first.startsWith('1/') ? `k_B/${first.slice(2)}` : `k_B·${first}`
}

const MAX_PAIRS = 0xffff

/** The terms by Zen node from the terms by pair (each `n` times): a node with one pair has its term; one with several,
 *  their sum in pair order, by the total's rules (a term that is not finite left out and counted; all missing: NaN;
 *  a sum too large to add up: NaN, not a bound). Each pair's views are taken once. */
function byNode(pairs: readonly ReactionPair[], value: (p: number) => Float64Array, bound: (p: number) => Uint8Array, n: number) {
  const groups = new Map<string, number[]>()
  pairs.forEach((p, i) => {
    if (p.node === null) return
    const key = zenNode(p.node)
    const g = groups.get(key)
    if (g) g.push(i)
    else groups.set(key, [i])
  })
  const perNode = new Map<string, Float64Array>()
  const nodeBound = new Map<string, Uint8Array>()
  const nodeMissing = new Map<string, Uint16Array>()
  for (const [key, idx] of groups) {
    const v = new Float64Array(n)
    const b = new Uint8Array(n)
    const m = new Uint16Array(n)
    const values = idx.map(value)
    const bounds = idx.map(bound)
    for (let t = 0; t < n; t++) {
      let sum = 0
      let flag = 0
      for (let k = 0; k < idx.length; k++) {
        const x = values[k][t]
        if (!Number.isFinite(x)) m[t]++
        else {
          sum += x
          flag |= bounds[k][t]
        }
      }
      if (m[t] === idx.length || !Number.isFinite(sum)) v[t] = NaN
      else {
        v[t] = sum
        b[t] = flag || m[t] > 0 ? 1 : 0
      }
    }
    perNode.set(key, v)
    nodeBound.set(key, b)
    nodeMissing.set(key, m)
  }
  return { perNode, nodeBound, nodeMissing }
}

/**
 * σ of a simulation (its fluxes, on its grid) with the pairs of knobs.json, on a given instance of atlas-core. `atol`
 * is fluxes.json's (the parity simulation's), not knobs.json's solver atol, which can be null; `rates` is
 * fluxes.json, for the unit. A pair whose reaction the result does not report (a result of stored trajectories has no
 * fluxes) has that term missing.
 */
export function sigmaWith(core: AtlasCore, result: SimResult, k: Knobs, atol: number, rates: RateUnits | null): Sigma {
  const pairs = k.reaction_pairs ?? []
  if (pairs.length > MAX_PAIRS) throw new Error(`σ counts at most ${MAX_PAIRS} pairs; the model has ${pairs.length}`)
  const n = result.times.length
  const jf = new Float64Array(pairs.length * n)
  const jr = new Float64Array(pairs.length * n)
  const put = (into: Float64Array, p: number, id: string) => {
    const v = result.fluxes?.get(id)
    if (v && v.length !== n) throw new Error(`σ: the rate of ${id} has ${v.length} values for ${n} times`)
    if (v) into.set(v, p * n)
    else into.fill(NaN, p * n, (p + 1) * n)
  }
  pairs.forEach((p, i) => {
    put(jf, i, p.forward)
    put(jr, i, p.reverse)
  })
  // the kernels write no infinity: a term or a total that is not finite is missing (NaN), the term counted
  const terms = core.sigmaTerms(jf, jr, atol)
  const sum = core.sigmaTotal(terms.value, terms.bound, pairs.length, n)
  const nodes = byNode(pairs, (p) => terms.value.subarray(p * n, (p + 1) * n), (p) => terms.bound.subarray(p * n, (p + 1) * n), n)
  return {
    t: result.times.slice(),
    // with no pair at all there is no σ (sigma.json's null), never 0; a total that is not finite is missing, whatever
    // module gave it (one of before the overflow rule, as a mix of two versions' files may give, can sum to ±Infinity)
    total: pairs.length ? sum.total.map((v) => (Number.isFinite(v) ? v : NaN)) : new Float64Array(n).fill(NaN),
    ...nodes,
    bound: sum.bound,
    missing: Uint16Array.from(sum.missing),
    nPairs: pairs.length,
    unit: sigmaUnit(pairs, rates),
  }
}

/** sigmaWith on the page's one atlas-core instance. */
export async function sigma(result: SimResult, k: Knobs, atol: number, rates: RateUnits | null): Promise<Sigma> {
  return sigmaWith((await atlasCore()).core, result, k, atol, rates)
}

/** σ as fitted from engine/sigma.json, at the parity simulation's times, in sigmaWith's shape: Zen's σ where the
 *  engine cannot run (no SIMD, no engine). A file of another format, or whose lengths disagree, is refused. */
export function sigmaStored(file: SigmaFile): Sigma {
  if (file.format !== SIGMA_FORMAT) throw new Error(`sigma.json is ${JSON.stringify(file.format)}, not ${SIGMA_FORMAT}`)
  const n = file.t.length
  const lengths = [file.total, file.bound, file.missing, ...file.nodes.flatMap((x) => [x.value, x.bound])].map((a) => a.length)
  if (lengths.some((l) => l !== n) || file.nodes.length !== file.n_pairs) throw new Error(`sigma.json: its series are not ${file.n_pairs} pairs at ${n} times`)
  const num = (a: (number | null)[]) => Float64Array.from(a, (v) => (v === null ? NaN : v))
  const flags = (a: boolean[]) => Uint8Array.from(a, (b) => (b ? 1 : 0))
  const value = file.nodes.map((x) => num(x.value))
  const bound = file.nodes.map((x) => flags(x.bound))
  return {
    t: num(file.t),
    total: num(file.total),
    ...byNode(file.nodes, (p) => value[p], (p) => bound[p], n),
    bound: flags(file.bound),
    missing: Uint16Array.from(file.missing),
    nPairs: file.n_pairs,
    unit: file.unit,
  }
}

/** a number of σ: 3 significant digits, an exponent below 10⁻³ and from 10⁴, written with the minus sign */
const num = (v: number) => (v !== 0 && (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-3) ? v.toExponential(2) : String(+v.toPrecision(3))).replaceAll('-', '−')
const amount = (v: number, unit: string | null) => `${num(v)} ${unit ?? IN_MODEL_UNITS}`
const missingWords = (m: number) => `(${m} ${m === 1 ? 'term' : 'terms'} missing)`

/** The readout of σ at time index i: "σ = … k_B/min"; "σ ≥ … k_B/min" when a term is a bound; "σ ≥ … k_B/min (n terms
 *  missing)" when some are missing; "missing" when σ is (every term missing, or no pair); "σ missing (too large to add
 *  up)" when the terms present add up to more than a float64 holds. */
export function sigmaWords(s: Sigma, i: number): string {
  const v = s.total[i]
  const m = s.missing[i]
  if (Number.isNaN(v)) return s.nPairs > 0 && m < s.nPairs ? 'σ missing (too large to add up)' : 'missing'
  if (m > 0) return `σ ≥ ${amount(v, s.unit)} ${missingWords(m)}`
  return `σ ${s.bound[i] ? '≥' : '='} ${amount(v, s.unit)}`
}

/** how many pairs σ at time index i sums: "over <n> of <m> pairs" */
export function sigmaOver(s: Sigma, i: number): string {
  return `over ${s.nPairs - s.missing[i]} of ${s.nPairs} pairs`
}

/** A Zen node's σ term at time index i, for its card: "σ = … k_B/min"; "σ ≥ … k_B/min (one-way, lower bound)" where it
 *  is a bound; "missing"; null for a node with no pair (no σ term to show). */
export function sigmaNodeWords(s: Sigma, node: string, i: number): string | null {
  const v = s.perNode.get(node)?.[i]
  if (v === undefined) return null
  if (Number.isNaN(v)) return 'missing'
  const m = s.nodeMissing.get(node)![i]
  if (m > 0) return `σ ≥ ${amount(v, s.unit)} ${missingWords(m)}`
  return s.nodeBound.get(node)![i] ? `σ ≥ ${amount(v, s.unit)} (one-way, lower bound)` : `σ = ${amount(v, s.unit)}`
}
