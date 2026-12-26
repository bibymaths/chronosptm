// "Compare with every curve": the distances of one query row to every row of its pool (or pools, with "both"), then
// its top-k, through atlas-core's kernels (the same code that wrote topk.i32/topk.f32; the browser's result must
// equal them bit for bit). The query may also be a curve that is not in the index (compareQuery, liveKnots). The
// distances are split over workers when there are several; each pair's distance does not depend on the split, so the
// result is the same on every path. A search can be cancelled (a newer one supersedes it): its jobs not yet sent to a
// worker are never sent, and the answer of one already running is dropped unread.
import type { SimilarityData, Neighbour, PoolInfo } from './data'
import type { AtlasCore, CandidateSet, Query } from '../wasm/atlas-core'

export interface DistanceJob {
  q: Query
  c: CandidateSet
  s: number
  minOverlap: number
  scaled: boolean
  timeScale: number | null
}

/** Something that computes distances: the page's own kernel instance, or a pool of workers. */
/** The error a cancelled search ends with (an AbortError, as fetch's). */
export const supersededError = () => new DOMException('a newer search superseded this one', 'AbortError')
export const isAbortError = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

export interface Distancer {
  /** `signal`: cancels the job (a job not yet started never starts; the answer of one running is dropped unread) */
  distances(job: DistanceJob, signal?: AbortSignal): Promise<Float32Array>
  readonly parallel: number
  readonly label: string
}

export class InlineDistancer implements Distancer {
  readonly parallel = 1
  constructor(readonly core: AtlasCore) {}
  get label() {
    return `this page’s thread, atlas-core ${this.core.isa}`
  }
  async distances(j: DistanceJob, signal?: AbortSignal) {
    if (signal?.aborted) throw supersededError()
    return this.core.distances(j.q, j.c, j.s, j.minOverlap, j.scaled, j.timeScale)
  }
}

export interface SearchResult {
  neighbours: Neighbour[]
  compared: number
  notComparable: number
  pools: number[]
  ms: number
}

export async function compareAll(data: SimilarityData, core: AtlasCore, dist: Distancer, i: number, opts: { both?: boolean; timeScale?: number | null } = {}): Promise<SearchResult> {
  const g = data.groups[i]
  return compareQuery(data, core, dist, data.query(i), (row) => data.groups[row] === g, data.searchPools(i, !!opts.both), opts)
}

/**
 * The same search for any query row: a row of the index (compareAll), or a curve that is not in it, resampled by the
 * index's rules (liveKnots, then atlas-core's resample: the Explorer's "your change", lib/explore/topk.ts). `skip` leaves
 * out the candidates of the query's own study and entity, as atlas-build does. The K of the index are found (index.json
 * `k`), nearest first, ties by the lower row. `signal` cancels it (it then rejects with supersededError()).
 */
export async function compareQuery(data: SimilarityData, core: AtlasCore, dist: Distancer, q: Query, skip: (row: number) => boolean, pools: PoolInfo[], opts: { timeScale?: number | null; signal?: AbortSignal } = {}): Promise<SearchResult> {
  const t = performance.now()
  const signal = opts.signal
  if (signal?.aborted) throw supersededError()
  const parts: Float32Array[] = []
  const map: number[] = []
  const excluded: number[] = []
  for (const p of pools) {
    // split the pool over the distancer's workers
    const chunks = Math.max(1, Math.min(dist.parallel, Math.ceil(p.rows / 256)))
    const size = Math.ceil(p.rows / chunks)
    const jobs: Promise<Float32Array>[] = []
    for (let s = 0; s < p.rows; s += size) {
      const count = Math.min(size, p.rows - s)
      jobs.push(dist.distances({ q, c: data.candidates(p.start + s, count), s: data.index.grid, minOverlap: data.index.min_overlap, scaled: p.scaled, timeScale: opts.timeScale ?? null }, signal))
    }
    const done = await Promise.all(jobs)
    if (signal?.aborted) throw supersededError()
    for (const d of done) parts.push(d)
    for (let r = 0; r < p.rows; r++) {
      if (skip(p.start + r)) excluded.push(map.length)
      map.push(p.start + r)
    }
  }
  const all = new Float32Array(map.length)
  let o = 0
  for (const d of parts) {
    all.set(d, o)
    o += d.length
  }
  const top = core.topK(all, data.k, excluded)
  const neighbours: Neighbour[] = []
  for (let j = 0; j < top.found; j++) neighbours.push({ row: map[top.rows[j]], dist: top.dist[j] })
  let nan = 0
  for (let j = 0; j < all.length; j++) if (Number.isNaN(all[j])) nan++
  return { neighbours, compared: all.length - excluded.length, notComparable: nan, pools: pools.map((p) => p.pool), ms: performance.now() - t }
}

/** A curve's knots as atlas-build takes them (crates/atlas-build/src/input.rs, classify), in float32: a missing value
 *  (NaN, as the gather leaves a null out of a model curve) is left out and counted; then, in this order, a curve with one
 *  time, times that do not strictly increase, or values all equal is left out of every pool, in words. */
export type Knots = { times: Float32Array; values: Float32Array; dropped: number } | { left: 'no point' | 'single time' | 'not increasing' | 'flat'; dropped: number }

export function liveKnots(times: ArrayLike<number>, values: ArrayLike<number>): Knots {
  const t: number[] = [], v: number[] = []
  let dropped = 0
  for (let j = 0; j < Math.min(times.length, values.length); j++) {
    const a = Math.fround(times[j]), b = Math.fround(values[j])
    if (Number.isFinite(a) && Number.isFinite(b)) {
      t.push(a)
      v.push(b)
    } else dropped++
  }
  if (!t.length) return { left: 'no point', dropped }
  if (t.length === 1) return { left: 'single time', dropped }
  for (let j = 1; j < t.length; j++) if (!(t[j - 1] < t[j])) return { left: 'not increasing', dropped }
  if (v.every((x) => x === v[0])) return { left: 'flat', dropped }
  return { times: Float32Array.from(t), values: Float32Array.from(v), dropped }
}

/** The query row of knots that liveKnots kept: resampled by atlas-core onto the index's R points over its own range. */
export function liveQuery(core: AtlasCore, k: { times: Float32Array; values: Float32Array }, r: number, noise: number | null): Query {
  return { row: core.resample(k.times, k.values, r), t0: k.times[0], t1: k.times[k.times.length - 1], noise: noise === null ? NaN : Math.fround(noise) }
}

/** A row's values at time t (FORMAT.md, "Row value"), in float32 arithmetic, for drawing the compared curves. */
export function rowValue(row: Float32Array, t0: number, t1: number, t: number): number {
  const f = Math.fround
  const R = row.length
  const p = f(f(f(f(t) - f(t0)) / f(f(t1) - f(t0))) * (R - 1))
  let i = Math.floor(p)
  i = Math.min(Math.max(i, 0), R - 2)
  const w = f(p - i)
  return f(row[i] + f(f(row[i + 1] - row[i]) * w))
}

/** The shared grid of two curves (FORMAT.md, "Shared grid"), or null when they are not comparable. */
export function sharedGrid(q: { t0: number; t1: number }, c: { t0: number; t1: number }, S: number, minOverlap: number): number[] | null {
  const f = Math.fround
  const lo = Math.max(f(q.t0), f(c.t0))
  const hi = Math.min(f(q.t1), f(c.t1))
  if (!(hi > lo) || !(f(hi - lo) >= f(f(minOverlap) * f(f(q.t1) - f(q.t0))))) return null
  return Array.from({ length: S }, (_, k) => f(lo + f(f(hi - lo) * f(k / (S - 1)))))
}
