// atlas-core's WebAssembly kernels (crates/atlas-core/WASM_ABI.md, ABI version 1): resample, distances, Fréchet with
// time, top-k. A thin wrapper over the C ABI: buffers are allocated in the module, filled, and freed after each call.
import { SIMD_PROBE, RELAXED_SIMD_PROBE } from '../platform/caps'

export type Isa = 'relaxed' | 'simd128' | 'scalar'
export const ISA_CODE: Record<Isa, number> = { scalar: 0, simd128: 3, relaxed: 4 }

interface Exports {
  memory: WebAssembly.Memory
  atlas_abi_version(): number
  atlas_alloc_f32(n: number): number
  atlas_free_f32(p: number, n: number): void
  atlas_alloc_u32(n: number): number
  atlas_free_u32(p: number, n: number): void
  atlas_isa(): number
  atlas_set_isa(c: number): number
  atlas_resample(n: number, t: number, v: number, r: number, out: number): number
  atlas_distances(r: number, q: number, q0: number, q1: number, qn: number, n: number, rows: number, t0: number, t1: number, noise: number, s: number, mo: number, scaled: number, out: number): number
  atlas_frechet(r: number, q: number, q0: number, q1: number, qn: number, n: number, rows: number, t0: number, t1: number, noise: number, s: number, mo: number, scaled: number, ts: number, out: number): number
  atlas_top_k(n: number, d: number, k: number, ex: number, nex: number, outRows: number, outDist: number): number
}

const CODES: Record<number, string> = {
  1: 'R is not a multiple of 16 of at least 16',
  2: 'S is not a multiple of 16 of at least 16',
  3: 'lengths do not agree',
  4: 'a curve to resample has fewer than 2 knots',
  5: 'the knot times are not finite and strictly increasing',
  6: 'time_scale is not a finite number above 0',
  7: 'the instruction set is unknown or not in this module',
  8: 'too many candidates',
  9: 'a null or misaligned pointer',
}
export class KernelError extends Error {}
const check = (rc: number, what: string) => {
  if (rc !== 0) throw new KernelError(`${what}: atlas-core returned ${rc} (${CODES[rc] ?? 'unknown code'})`)
}

/** The best module this engine validates, in the order relaxed, simd128, scalar (WASM_ABI.md). */
export function bestIsa(): Isa {
  if (typeof WebAssembly !== 'object') throw new Error('no WebAssembly')
  if (WebAssembly.validate(RELAXED_SIMD_PROBE)) return 'relaxed'
  if (WebAssembly.validate(SIMD_PROBE)) return 'simd128'
  return 'scalar'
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
    if (x.atlas_abi_version() !== 1) throw new Error(`atlas-core ABI ${x.atlas_abi_version()}, expected 1`)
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
}
