// The similarity files of a snapshot (FORMAT.md "similarity/"): index.json, the resampled rows (rows-NNNN.f32), and
// the precomputed top-k (topk.i32, topk.f32), every file checked against atlas.json (and the row files also against
// index.json). Pools are contiguous row ranges; curves of one (study, entity) group are never each other's neighbours.
import type { Atlas } from '../data/atlas'
import { P } from '../data/atlas'
import type { SimilarityIndex } from '../data/types'
import type { CandidateSet, Query } from '../wasm/atlas-core'

export interface PoolInfo {
  pool: number
  kind: string
  value_type: string
  scaled: boolean
  start: number
  rows: number
}

export interface Neighbour {
  row: number
  dist: number
}

export class SimilarityData {
  readonly n: number
  readonly r: number
  readonly k: number
  readonly pools: PoolInfo[]
  readonly groups: Int32Array
  t0: Float32Array
  t1: Float32Array
  noise: Float32Array
  private byId = new Map<string, number>()

  constructor(
    readonly index: SimilarityIndex,
    public rows: Float32Array,
    readonly topkI: Int32Array,
    readonly topkF: Float32Array,
  ) {
    const c = index.curves
    this.n = c.id.length
    this.r = index.resolution
    this.k = index.k
    if (rows.length !== this.n * this.r) throw new Error(`similarity rows hold ${rows.length} values, index.json needs ${this.n} × ${this.r}`)
    if (topkI.length !== this.n * this.k || topkF.length !== this.n * this.k) throw new Error('similarity top-k files do not match index.json (N × K)')
    this.t0 = Float32Array.from(c.t0)
    this.t1 = Float32Array.from(c.t1)
    this.noise = Float32Array.from(c.noise.map((x) => (x === null ? NaN : x)))
    const g = new Map<string, number>()
    this.groups = Int32Array.from(c.id.map((_, i) => {
      const key = `${c.study_key[i] === null ? '\u0001' : c.study_key[i]}\u0000${c.entity_id[i]}`
      let v = g.get(key)
      if (v === undefined) g.set(key, (v = g.size))
      return v
    }))
    c.id.forEach((id, i) => this.byId.set(id, i))
    this.pools = index.pools.map((p) => {
      let start = -1
      let count = 0
      for (let i = 0; i < this.n; i++)
        if (c.pool[i] === p.pool) {
          if (start < 0) start = i
          count++
        }
      if (count !== p.rows) throw new Error(`pool ${p.pool}: index.json says ${p.rows} rows, the curve table has ${count}`)
      for (let i = start; i < start + count; i++) if (c.pool[i] !== p.pool) throw new Error(`pool ${p.pool} is not one contiguous row range`)
      return { pool: p.pool, kind: p.kind, value_type: p.value_type, scaled: p.scaled, start, rows: count }
    })
  }

  static async load(atlas: Atlas): Promise<SimilarityData> {
    const index = await atlas.similarityIndex()
    const parts: Float32Array[] = []
    for (const f of index.files.filter((x) => /rows-\d+\.f32$/.test(x.path)).sort((a, b) => a.path.localeCompare(b.path))) {
      const listed = atlas.snap.entry(f.path)
      if (!listed) throw new Error(`${f.path} is in similarity/index.json but not in atlas.json`)
      if (listed.sha256 !== f.sha256) throw new Error(`${f.path}: index.json lists sha256 ${f.sha256}, atlas.json ${listed.sha256}`)
      const b = await atlas.snap.bytes(f.path)
      parts.push(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)))
    }
    const total = parts.reduce((s, p) => s + p.length, 0)
    const rows = new Float32Array(total)
    let o = 0
    for (const p of parts) {
      rows.set(p, o)
      o += p.length
    }
    const ti = await atlas.snap.bytes(P.simTopkI)
    const tf = await atlas.snap.bytes(P.simTopkF)
    return new SimilarityData(index, rows, new Int32Array(ti.buffer.slice(ti.byteOffset, ti.byteOffset + ti.byteLength)), new Float32Array(tf.buffer.slice(tf.byteOffset, tf.byteOffset + tf.byteLength)))
  }

  rowOf(id: string): number | undefined {
    return this.byId.get(id)
  }
  poolOf(i: number): PoolInfo {
    const p = this.index.curves.pool[i]
    return this.pools.find((x) => x.pool === p)!
  }
  row(i: number): Float32Array {
    return this.rows.subarray(i * this.r, (i + 1) * this.r)
  }
  query(i: number): Query {
    return { row: this.row(i), t0: this.t0[i], t1: this.t1[i], noise: this.noise[i] }
  }
  candidates(start: number, count: number): CandidateSet {
    return { r: this.r, n: count, rows: this.rows.subarray(start * this.r, (start + count) * this.r), t0: this.t0.subarray(start, start + count), t1: this.t1.subarray(start, start + count), noise: this.noise.subarray(start, start + count) }
  }
  /** The precomputed neighbours of row i, as atlas-build wrote them. */
  precomputed(i: number): Neighbour[] {
    const out: Neighbour[] = []
    for (let j = 0; j < this.k; j++) {
      const row = this.topkI[i * this.k + j]
      if (row < 0) break
      out.push({ row, dist: this.topkF[i * this.k + j] })
    }
    return out
  }
  /** pools that may be searched together with row i's pool: its own, or with "both" every pool of the same value type and scaled flag */
  searchPools(i: number, both: boolean): PoolInfo[] {
    const own = this.poolOf(i)
    if (!both) return [own]
    return this.pools.filter((p) => p.value_type === own.value_type && p.scaled === own.scaled)
  }
  curve(i: number) {
    const c = this.index.curves
    return { row: i, id: c.id[i], kind: c.kind[i], value_type: c.value_type[i], study_key: c.study_key[i], entity_id: c.entity_id[i], condition: c.condition[i], source: c.source[i], t0: c.t0[i], t1: c.t1[i], noise: c.noise[i], n_points: c.n_points[i], pool: c.pool[i] }
  }
}
