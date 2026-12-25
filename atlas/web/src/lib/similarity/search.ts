// "Compare with every curve": the distances of one query row to every row of its pool (or pools, with "both"), then
// its top-k, through atlas-core's kernels (the same code that wrote topk.i32/topk.f32; the browser's result must
// equal them bit for bit). The distances are split over workers when there are several; each pair's distance does
// not depend on the split, so the result is the same on every path.
import type { SimilarityData, Neighbour } from './data'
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
export interface Distancer {
  distances(job: DistanceJob): Promise<Float32Array>
  readonly parallel: number
  readonly label: string
}

export class InlineDistancer implements Distancer {
  readonly parallel = 1
  constructor(readonly core: AtlasCore) {}
  get label() {
    return `this page’s thread, atlas-core ${this.core.isa}`
  }
  async distances(j: DistanceJob) {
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
  const t = performance.now()
  const pools = data.searchPools(i, !!opts.both)
  const q = data.query(i)
  const g = data.groups[i]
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
      jobs.push(dist.distances({ q, c: data.candidates(p.start + s, count), s: data.index.grid, minOverlap: data.index.min_overlap, scaled: data.pools.find((x) => x.pool === p.pool)!.scaled, timeScale: opts.timeScale ?? null }))
    }
    for (const d of await Promise.all(jobs)) parts.push(d)
    for (let r = 0; r < p.rows; r++) {
      if (data.groups[p.start + r] === g) excluded.push(map.length)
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
