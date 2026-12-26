// atlas-core's WebAssembly kernels (crates/atlas-core/WASM_ABI.md, ABI version 5): resample, distances, Fréchet with
// time, top-k, change points, the distance to the measured data (rss_batch), the force layout of Zen mode
// (force_layout) and its entropy production rate σ (sigma_terms, sigma_total). A thin wrapper over the C ABI: buffers are allocated in the module, filled, and freed after each call. atlasCore() is the page's one instance: the best module this engine validates (relaxed, simd128,
// scalar), checked against wasm/manifest.json; relaxed SIMD and then simd128 are each kept only if their results equal
// the scalar kernels' bit for bit on a self-check of every kernel (seeded INVENTED rows, series, a graph and fluxes).
import { atlasCoreModule } from '../platform/caps'
import { retryAfterDeploy, wasmBytes, WasmStale } from './load'

export type Isa = 'relaxed' | 'simd128' | 'scalar'
export const ISA_CODE: Record<Isa, number> = { scalar: 0, simd128: 3, relaxed: 4 }

interface Exports {
  memory: WebAssembly.Memory
  atlas_abi_version(): number
  atlas_alloc_f32(n: number): number
  atlas_free_f32(p: number, n: number): void
  atlas_alloc_u32(n: number): number
  atlas_free_u32(p: number, n: number): void
  atlas_alloc_f64(n: number): number
  atlas_free_f64(p: number, n: number): void
  atlas_alloc_u8(n: number): number
  atlas_free_u8(p: number, n: number): void
  atlas_isa(): number
  atlas_set_isa(c: number): number
  atlas_resample(n: number, t: number, v: number, r: number, out: number): number
  atlas_distances(r: number, q: number, q0: number, q1: number, qn: number, n: number, rows: number, t0: number, t1: number, noise: number, s: number, mo: number, scaled: number, out: number): number
  atlas_frechet(r: number, q: number, q0: number, q1: number, qn: number, n: number, rows: number, t0: number, t1: number, noise: number, s: number, mo: number, scaled: number, ts: number, out: number): number
  atlas_top_k(n: number, d: number, k: number, ex: number, nex: number, outRows: number, outDist: number): number
  atlas_cp_detect_batch(ys: number, nSeries: number, n: number, pen: number, floor: number, out: number, counts: number): number
  atlas_rss_batch(measured: number, simulated: number, nSeries: number, nPoints: number, outRss: number, outN: number): number
  atlas_force_layout(n: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, role: number, group: number, nGroups: number, anchors: number, nLinks: number, links: number, spread: number, alpha: number, iters: number): number
  atlas_sigma_terms(jf: number, jr: number, n: number, atol: number, outValue: number, outBound: number): number
  atlas_sigma_total(terms: number, bound: number, nPairs: number, nTimes: number, outTotal: number, outBound: number, outMissing: number): number
}

const CODES: Record<number, string> = {
  1: 'R is not a multiple of 16 of at least 16',
  2: 'S is not a multiple of 16 of at least 16',
  3: 'lengths do not agree',
  4: 'a curve to resample has fewer than 2 knots',
  5: 'the knot times are not finite and strictly increasing',
  6: 'time_scale is not a finite number above 0',
  7: 'the instruction set is unknown or not in this module',
  8: 'too many candidates, or a change-point batch, rss batch, force layout or σ batch too large',
  9: 'a null or misaligned pointer',
  10: 'the penalty is neither MBIC nor BIC',
  11: 'the noise floor is not a finite number of at least 0',
  12: 'an index out of range: a group without an anchor, or a link to a node that is not there',
  13: 'a role that is not 0 (node), 1 (mover) or 2 (hub)',
  14: 'atol is not a finite number of at least 0',
}
const ABI = 5
export class KernelError extends Error {}
const check = (rc: number, what: string) => {
  if (rc !== 0) throw new KernelError(`${what}: atlas-core returned ${rc} (${CODES[rc] ?? 'unknown code'})`)
}

/** The best module this engine validates, in the order relaxed, simd128, scalar (WASM_ABI.md): the site's one SIMD
 *  detection (platform/caps.ts). */
export function bestIsa(): Isa {
  if (typeof WebAssembly !== 'object') throw new Error('no WebAssembly')
  return atlasCoreModule()
}

export interface CandidateSet {
  r: number
  n: number
  rows: Float32Array
  t0: Float32Array
  t1: Float32Array
  noise: Float32Array
}
export interface Query {
  row: Float32Array
  t0: number
  t1: number
  noise: number
}

/** A layout for force_layout: n nodes (x, y, z: the seeded positions; r, role, group: n each; role 0 node, 1 mover,
 *  2 hub; group an index into the anchors), the anchors (x, y, z per group), the links (source, target pairs of node
 *  indices), and livegraph's spread, starting alpha (1, or 0.6 warm) and iterations. Velocities start at 0. */
export interface ForceInput {
  x: ArrayLike<number>
  y: ArrayLike<number>
  z: ArrayLike<number>
  r: ArrayLike<number>
  role: ArrayLike<number>
  group: ArrayLike<number>
  anchors: ArrayLike<number>
  links: ArrayLike<number>
  spread: number
  alpha: number
  iters: number
}
/** the positions force_layout leaves the nodes at, n each */
export interface Positions {
  x: Float64Array
  y: Float64Array
  z: Float64Array
}

export class AtlasCore {
  private constructor(
    readonly x: Exports,
    readonly isa: Isa,
    readonly module: WebAssembly.Module,
  ) {}

  /** Compiles bytes that wasmBytes has already checked against wasm/manifest.json. Only the page compiles: a worker
   *  is sent the compiled module (fromModule), never bytes. */
  static async create(bytes: Uint8Array, isa: Isa): Promise<AtlasCore> {
    return AtlasCore.fromModule(await WebAssembly.compile(bytes as BufferSource), isa)
  }

  static fromModule(mod: WebAssembly.Module, isa: Isa): AtlasCore {
    if (!(mod instanceof WebAssembly.Module)) throw new Error('atlas-core: not a compiled WebAssembly module')
    const x = new WebAssembly.Instance(mod, {}).exports as unknown as Exports
    // another ABI: an atlas-core of another build, as the service worker of the version before may answer (load.ts)
    if (x.atlas_abi_version() !== ABI) throw new WasmStale(`The atlas-core module was refused: atlas-core ABI ${x.atlas_abi_version()}, expected ${ABI}.`)
    return new AtlasCore(x, isa, mod)
  }

  /** run the kernels of another instruction set of this module (0 scalar, 3 simd128, 4 relaxed) */
  setIsa(code: number) {
    check(this.x.atlas_set_isa(code), 'atlas_set_isa')
  }
  get isaCode(): number {
    return this.x.atlas_isa()
  }

  private f32(a: ArrayLike<number> | number): [number, number] {
    const n = typeof a === 'number' ? a : a.length
    const p = n ? this.x.atlas_alloc_f32(n) : 0
    return [p, n]
  }

  resample(times: Float32Array, values: Float32Array, r: number): Float32Array {
    const [pt, nt] = this.f32(times)
    const [pv] = this.f32(values)
    const [po, no] = this.f32(r)
    const m = this.x.memory.buffer
    new Float32Array(m, pt, nt).set(times)
    new Float32Array(m, pv, nt).set(values)
    const rc = this.x.atlas_resample(nt, pt, pv, r, po)
    const out = new Float32Array(this.x.memory.buffer, po, no).slice()
    this.x.atlas_free_f32(pt, nt)
    this.x.atlas_free_f32(pv, nt)
    this.x.atlas_free_f32(po, no)
    check(rc, 'atlas_resample')
    return out
  }

  /** distances (or Fréchet with time when timeScale is given) of a query to every candidate; NaN = not comparable */
  distances(q: Query, c: CandidateSet, s: number, minOverlap: number, scaled: boolean, timeScale: number | null = null): Float32Array {
    const r = c.r
    const [pq] = this.f32(r)
    const [pr, nr] = this.f32(c.n * r)
    const [p0] = this.f32(c.n)
    const [p1] = this.f32(c.n)
    const [pn] = this.f32(c.n)
    const [po] = this.f32(c.n)
    const m = this.x.memory.buffer
    new Float32Array(m, pq, r).set(q.row)
    if (c.n) {
      new Float32Array(m, pr, nr).set(c.rows.subarray(0, nr))
      new Float32Array(m, p0, c.n).set(c.t0)
      new Float32Array(m, p1, c.n).set(c.t1)
      new Float32Array(m, pn, c.n).set(c.noise)
    }
    const rc =
      timeScale === null
        ? this.x.atlas_distances(r, pq, q.t0, q.t1, q.noise, c.n, pr, p0, p1, pn, s, minOverlap, scaled ? 1 : 0, po)
        : this.x.atlas_frechet(r, pq, q.t0, q.t1, q.noise, c.n, pr, p0, p1, pn, s, minOverlap, scaled ? 1 : 0, timeScale, po)
    const out = c.n ? new Float32Array(this.x.memory.buffer, po, c.n).slice() : new Float32Array(0)
    this.x.atlas_free_f32(pq, r)
    if (c.n) {
      this.x.atlas_free_f32(pr, nr)
      for (const p of [p0, p1, pn, po]) this.x.atlas_free_f32(p, c.n)
    }
    check(rc, timeScale === null ? 'atlas_distances' : 'atlas_frechet')
    return out
  }

  /** the k smallest distances (ties: lower row), leaving out NaN and the excluded rows */
  topK(d: Float32Array, k: number, excluded: number[]): { rows: Int32Array; dist: Float32Array; found: number } {
    const n = d.length
    const [pd] = this.f32(n)
    const pe = excluded.length ? this.x.atlas_alloc_u32(excluded.length) : 0
    const pr = this.x.atlas_alloc_u32(k)
    const [pdist] = this.f32(k)
    const m = this.x.memory.buffer
    if (n) new Float32Array(m, pd, n).set(d)
    if (excluded.length) new Uint32Array(m, pe, excluded.length).set(excluded)
    const found = this.x.atlas_top_k(n, pd, k, pe, excluded.length, pr, pdist)
    const rows = new Int32Array(this.x.memory.buffer, pr, k).slice()
    const dist = new Float32Array(this.x.memory.buffer, pdist, k).slice()
    if (n) this.x.atlas_free_f32(pd, n)
    if (excluded.length) this.x.atlas_free_u32(pe, excluded.length)
    this.x.atlas_free_u32(pr, k)
    this.x.atlas_free_f32(pdist, k)
    if (found < 0) check(-found, 'atlas_top_k')
    return { rows, dist, found }
  }

  /** change points of nSeries series of n values each (ys, row-major); pen 0 = MBIC, 1 = BIC. counts is the number of
   *  changes of each series, out their (at, from, to) triples in series order. */
  detectChanges(ys: Float64Array, nSeries: number, n: number, pen: number, floor: number): { counts: Uint32Array; out: Uint32Array } {
    const cells = nSeries * n
    if (ys.length !== cells) throw new Error(`atlas-core: ${ys.length} values are not ${nSeries} series of ${n}`)
    let py = 0
    let po = 0
    let pc = 0
    try {
      if (cells) {
        py = this.x.atlas_alloc_f64(cells)
        po = this.x.atlas_alloc_u32(3 * cells)
      }
      if (nSeries) pc = this.x.atlas_alloc_u32(nSeries)
      new Float64Array(this.x.memory.buffer, py, cells).set(ys)
      const total = this.x.atlas_cp_detect_batch(py, nSeries, n, pen, floor, po, pc)
      if (total < 0) check(-total, 'atlas_cp_detect_batch')
      const m = this.x.memory.buffer
      return { counts: new Uint32Array(m, pc, nSeries).slice(), out: new Uint32Array(m, po, 3 * total).slice() }
    } finally {
      // a pointer of 0 (no buffer) is left alone by the free exports
      this.x.atlas_free_f64(py, cells)
      this.x.atlas_free_u32(po, 3 * cells)
      this.x.atlas_free_u32(pc, nSeries)
    }
  }

  /** the residual sum of squares of nSeries series of nPoints values each (measured and simulated, row-major; a
   *  shorter series padded with NaN): rss[i] = Σ (measured − simulated)² over the points of series i where neither
   *  side is NaN, in atlas-core's fixed order, and n[i] how many points that is. A NaN is missing: left out and not
   *  counted. */
  rssBatch(measured: Float64Array, simulated: Float64Array, nSeries: number, nPoints: number): { rss: Float64Array; n: Uint32Array } {
    if (!(Number.isSafeInteger(nSeries) && nSeries >= 0 && Number.isSafeInteger(nPoints) && nPoints >= 0)) throw new Error(`atlas-core: ${nSeries} series of ${nPoints} points`)
    const cells = nSeries * nPoints
    if (measured.length !== cells || simulated.length !== cells)
      throw new Error(`atlas-core: ${measured.length} measured and ${simulated.length} simulated values are not ${nSeries} series of ${nPoints}`)
    let pm = 0
    let ps = 0
    let pr = 0
    let pn = 0
    try {
      if (cells) {
        pm = this.x.atlas_alloc_f64(cells)
        ps = this.x.atlas_alloc_f64(cells)
      }
      if (nSeries) {
        pr = this.x.atlas_alloc_f64(nSeries)
        pn = this.x.atlas_alloc_u32(nSeries)
      }
      const m = this.x.memory.buffer
      new Float64Array(m, pm, cells).set(measured)
      new Float64Array(m, ps, cells).set(simulated)
      check(this.x.atlas_rss_batch(pm, ps, nSeries, nPoints, pr, pn), 'atlas_rss_batch')
      const b = this.x.memory.buffer
      return { rss: new Float64Array(b, pr, nSeries).slice(), n: new Uint32Array(b, pn, nSeries).slice() }
    } finally {
      // a pointer of 0 (no buffer) is left alone by the free exports
      this.x.atlas_free_f64(pm, cells)
      this.x.atlas_free_f64(ps, cells)
      this.x.atlas_free_f64(pr, nSeries)
      this.x.atlas_free_u32(pn, nSeries)
    }
  }

  /** the σ term of each element of the fluxes jf (J⁺) and jr (J⁻) with the solver's absolute tolerance atol
   *  (WASM_ABI.md): (jf − jr) · ln(jf / jr) with both above atol, the lower bound 2 (jf − jr)² / (jf + jr) with one at
   *  or below it (bound 1; a negative flux counts as 0), 0 with both, NaN (missing) where a flux is not finite or the
   *  term would be (too large for a float64); the same bits on every instruction set and natively. */
  sigmaTerms(jf: Float64Array, jr: Float64Array, atol: number): { value: Float64Array; bound: Uint8Array } {
    const n = jf.length
    if (jr.length !== n) throw new Error(`atlas-core: ${n} forward and ${jr.length} reverse fluxes`)
    const p: number[] = []
    try {
      // every allocation before the first view, one at a time: each is freed below if a later one fails
      if (n) {
        for (let k = 0; k < 3; k++) p.push(this.x.atlas_alloc_f64(n))
        p.push(this.x.atlas_alloc_u8(n))
      }
      const [pf = 0, pr = 0, pv = 0, pb = 0] = p
      const m = this.x.memory.buffer
      new Float64Array(m, pf, n).set(jf)
      new Float64Array(m, pr, n).set(jr)
      check(this.x.atlas_sigma_terms(pf, pr, n, atol, pv, pb), 'atlas_sigma_terms')
      const b = this.x.memory.buffer
      return { value: new Float64Array(b, pv, n).slice(), bound: new Uint8Array(b, pb, n).slice() }
    } finally {
      p.forEach((q, k) => (k === 3 ? this.x.atlas_free_u8(q, n) : this.x.atlas_free_f64(q, n)))
    }
  }

  /** σ of each of nTimes times over nPairs pairs: terms and bound are nPairs × nTimes, pair-major (terms[p · nTimes +
   *  t], as sigmaTerms gives them for pair-major fluxes). total[t] sums time t's terms in atlas-core's fixed order, the
   *  missing (not finite) ones left out and counted in missing[t]; bound[t] is 1 when the total is a lower bound (a
   *  term is missing, or one is a bound: σ ≥ total). A time whose every term is missing has no total: NaN (never 0),
   *  bound 0; so has a time whose sum is too large to add up (missing[t] below nPairs). With no pair at all every
   *  total is 0. */
  sigmaTotal(terms: Float64Array, bound: Uint8Array, nPairs: number, nTimes: number): { total: Float64Array; bound: Uint8Array; missing: Uint32Array } {
    if (!(Number.isSafeInteger(nPairs) && nPairs >= 0 && Number.isSafeInteger(nTimes) && nTimes >= 0)) throw new Error(`atlas-core: ${nPairs} pairs at ${nTimes} times`)
    const cells = nPairs * nTimes
    if (terms.length !== cells || bound.length !== cells)
      throw new Error(`atlas-core: ${terms.length} terms and ${bound.length} flags are not ${nPairs} pairs at ${nTimes} times`)
    let [pt, pb, po, pob, pm] = [0, 0, 0, 0, 0]
    try {
      if (cells) {
        pt = this.x.atlas_alloc_f64(cells)
        pb = this.x.atlas_alloc_u8(cells)
      }
      if (nTimes) {
        po = this.x.atlas_alloc_f64(nTimes)
        pob = this.x.atlas_alloc_u8(nTimes)
        pm = this.x.atlas_alloc_u32(nTimes)
      }
      const m = this.x.memory.buffer
      new Float64Array(m, pt, cells).set(terms)
      new Uint8Array(m, pb, cells).set(bound)
      check(this.x.atlas_sigma_total(pt, pb, nPairs, nTimes, po, pob, pm), 'atlas_sigma_total')
      const b = this.x.memory.buffer
      return { total: new Float64Array(b, po, nTimes).slice(), bound: new Uint8Array(b, pob, nTimes).slice(), missing: new Uint32Array(b, pm, nTimes).slice() }
    } finally {
      // a pointer of 0 (no buffer) is left alone by the free exports
      this.x.atlas_free_f64(pt, cells)
      this.x.atlas_free_u8(pb, cells)
      this.x.atlas_free_f64(po, nTimes)
      this.x.atlas_free_u8(pob, nTimes)
      this.x.atlas_free_u32(pm, nTimes)
    }
  }

  /** the force layout of Zen mode: input.iters iterations of the livegraph viewer's relayout from the seeded
   *  positions, velocities from 0, in atlas-core's fixed order (the same bits on every instruction set). */
  forceLayout(input: ForceInput): Positions {
    const n = input.x.length
    for (const k of ['y', 'z', 'r', 'role', 'group'] as const)
      if (input[k].length !== n) throw new Error(`atlas-core: ${k} has ${input[k].length} values, not one for each of ${n} nodes`)
    if (input.anchors.length % 3) throw new Error(`atlas-core: ${input.anchors.length} anchors values are not x, y, z per group`)
    if (input.links.length % 2) throw new Error(`atlas-core: ${input.links.length} links values are not source, target pairs`)
    if (!(Number.isInteger(input.iters) && input.iters >= 0 && input.iters <= 0xffffffff)) throw new Error(`atlas-core: ${input.iters} iterations`)
    const nGroups = input.anchors.length / 3
    const nLinks = input.links.length / 2
    const f64 = (len: number) => (len ? this.x.atlas_alloc_f64(len) : 0)
    const u32 = (len: number) => (len ? this.x.atlas_alloc_u32(len) : 0)
    const p: number[] = []
    try {
      // x, y, z, vx, vy, vz, r; role, group; anchors; links (every allocation before the first view)
      for (let k = 0; k < 7; k++) p.push(f64(n))
      p.push(u32(n), u32(n), f64(3 * nGroups), u32(2 * nLinks))
      const m = this.x.memory.buffer
      new Float64Array(m, p[0], n).set(input.x)
      new Float64Array(m, p[1], n).set(input.y)
      new Float64Array(m, p[2], n).set(input.z)
      new Float64Array(m, p[6], n).set(input.r)
      new Uint32Array(m, p[7], n).set(input.role)
      new Uint32Array(m, p[8], n).set(input.group)
      new Float64Array(m, p[9], 3 * nGroups).set(input.anchors)
      new Uint32Array(m, p[10], 2 * nLinks).set(input.links)
      const [px, py, pz, pvx, pvy, pvz, pr, prole, pg, pa, pl] = p
      check(this.x.atlas_force_layout(n, px, py, pz, pvx, pvy, pvz, pr, prole, pg, nGroups, pa, nLinks, pl, input.spread, input.alpha, input.iters), 'atlas_force_layout')
      const b = this.x.memory.buffer
      return { x: new Float64Array(b, px, n).slice(), y: new Float64Array(b, py, n).slice(), z: new Float64Array(b, pz, n).slice() }
    } finally {
      // a pointer of 0 (no buffer) is left alone by the free exports
      const lens = [n, n, n, n, n, n, n, n, n, 3 * nGroups, 2 * nLinks]
      p.forEach((q, k) => (k === 7 || k === 8 || k === 10 ? this.x.atlas_free_u32(q, lens[k]) : this.x.atlas_free_f64(q, lens[k])))
    }
  }
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** true when the module's current kernels give the same bits as its scalar kernels on seeded invented rows, the
 *  same change points on seeded invented series, the same residual sums of squares on seeded invented series with
 *  missing points, the same force layout of a seeded invented graph, and the same σ terms, totals, flags and missing
 *  counts of seeded invented fluxes (σ's relaxed build has its own lane select) */
export function selfCheck(core: AtlasCore, code: number): boolean {
  const r = rng(7)
  const R = 64
  const n = 97
  const rows = Float32Array.from({ length: n * R }, () => r() * 4 - 2)
  const t0 = Float32Array.from({ length: n }, () => r() * 10)
  const t1 = Float32Array.from(t0, (x) => x + 5 + r() * 100)
  const noise = Float32Array.from({ length: n }, () => (r() < 0.2 ? NaN : 0.05 + r()))
  const c = { r: R, n, rows, t0, t1, noise }
  const q = { row: rows.subarray(0, R), t0: t0[0], t1: t1[0], noise: noise[0] }
  // change points: 12 series of 80 values, each with three steps and noise
  const nSeries = 12
  const len = 80
  const ys = Float64Array.from({ length: nSeries * len }, (_, i) => Math.floor((i % len) / 20) * (1 + Math.floor(i / len) / 4) + r() - 0.5)
  // distance to measured: 9 series of 37 points (a tail of 1), one point in 8 missing on either side
  const rm = Float64Array.from({ length: 9 * 37 }, () => (r() < 0.125 ? NaN : r() * 6 - 3))
  const rs = Float64Array.from(rm, (v) => (r() < 0.125 ? NaN : v + r() - 0.5))
  // force layout: 37 nodes in 3 groups (a tail of 1 after blocks of 4), some pairs beyond the cut-off, 20 iterations
  const fn = 37
  const group = Uint32Array.from({ length: fn }, (_, i) => i % 3)
  const anchors = Float64Array.from([0, 0, 0, 240, 0, 0, 0, 240, 0])
  const at = (k: number) => Float64Array.from(group, (g) => anchors[3 * g + k] + (r() - 0.5) * 360)
  const force: ForceInput = {
    x: at(0), y: at(1), z: at(2),
    r: Float64Array.from({ length: fn }, () => 2 + r() * 5),
    role: Uint32Array.from({ length: fn }, () => Math.floor(r() * 3)),
    group, anchors,
    links: Uint32Array.from({ length: 2 * fn }, () => Math.floor(r() * fn)),
    spread: 1.8, alpha: 1, iters: 20,
  }
  // σ: 9 pairs at 37 times (a tail of 1 after blocks of 4, for the terms and for the totals), rates near equilibrium
  // and far from it, at and below atol, missing, and near the largest float64 (terms and sums that overflow)
  const sp = 9
  const st = 37
  const flux = () => {
    const w = r()
    return w < 0.05 ? NaN : w < 0.1 ? 1e-9 * r() : w < 0.14 ? 1e306 * (1 + r()) : Math.exp(r() * 20 - 10)
  }
  const jf = Float64Array.from({ length: sp * st }, flux)
  const jr = Float64Array.from(jf, (v) => (r() < 0.4 ? v * (1 + (r() - 0.5) * 1e-3) : flux()))
  const run = () => {
    const d = [core.distances(q, c, 32, 0.5, true), core.distances(q, c, 32, 0.5, false), core.distances(q, c, 32, 0.5, true, 7.5)]
    const cp = [0, 1].map((pen) => core.detectChanges(ys, nSeries, len, pen, 0.1))
    const rss = core.rssBatch(rm, rs, 9, 37)
    const f = core.forceLayout(force)
    const sg = core.sigmaTerms(jf, jr, 1e-8)
    const sum = core.sigmaTotal(sg.value, sg.bound, sp, st)
    return [...d.map((x) => new Uint32Array(x.buffer)), ...cp.flatMap((x) => [x.counts, x.out]), new Uint32Array(rss.rss.buffer), rss.n, ...[f.x, f.y, f.z].map((a) => new Uint32Array(a.buffer)),
      new Uint32Array(sg.value.buffer), sg.bound, new Uint32Array(sum.total.buffer), sum.bound, sum.missing]
  }
  core.setIsa(code)
  const a = run()
  core.setIsa(0)
  const b = run()
  core.setIsa(code)
  return a.every((x, i) => x.length === b[i].length && x.every((v, j) => v === b[i][j]))
}

export interface Loaded {
  core: AtlasCore
  isa: Isa
  /** the instruction set the kernels run on (the self-check may have lowered it) */
  isaCode: number
  notes: string[]
}

/** The kernels to run in the module of instruction set `module`: relaxed, then simd128, then scalar, each kept only
 *  if `check` (the self-check of that code) passes. */
export function chooseKernels(module: Isa, check: (code: number) => boolean): { isa: Isa; code: number; notes: string[] } {
  if (module === 'relaxed') {
    if (check(ISA_CODE.relaxed)) return { isa: module, code: ISA_CODE.relaxed, notes: ['Relaxed SIMD validated and gave the same bits as the scalar kernels on the self-check.'] }
    if (check(ISA_CODE.simd128))
      return { isa: module, code: ISA_CODE.simd128, notes: ['Relaxed SIMD validates here but its results differed from the scalar kernels on the self-check, so the simd128 kernels run instead.'] }
    return { isa: 'scalar', code: ISA_CODE.scalar, notes: ['Relaxed SIMD validates here but its results, and then those of simd128, differed from the scalar kernels on the self-check, so the scalar kernels run instead.'] }
  }
  if (module === 'simd128' && !check(ISA_CODE.simd128))
    return { isa: 'scalar', code: ISA_CODE.scalar, notes: ['SIMD results differed from the scalar kernels on the self-check, so the scalar kernels run instead.'] }
  return { isa: module, code: ISA_CODE[module], notes: [] }
}

async function load(): Promise<Loaded> {
  const module = bestIsa()
  // a module of another ABI after a deploy: tried once more once the new service worker holds the new version
  const core = await retryAfterDeploy(async () => AtlasCore.create(await wasmBytes(`atlas/atlas-core-${module}.wasm`), module))
  const { isa, code, notes } = chooseKernels(module, (c) => selfCheck(core, c))
  core.setIsa(code)
  return { core, isa, isaCode: code, notes }
}

let loaded: Promise<Loaded> | null = null

/** The page's one atlas-core instance, loaded on first use and shared by everything that calls the kernels; a failed
 *  load is tried again on the next call. */
export function atlasCore(): Promise<Loaded> {
  if (!loaded) {
    loaded = load()
    loaded.catch(() => (loaded = null))
  }
  return loaded
}
