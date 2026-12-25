// Parquet lookups over verified snapshot files, with hyparquet. The tables are sorted (entity_id, study_key, …) in
// 4096-row groups; a lookup reads only the row groups whose column statistics (min/max) can hold the value asked for,
// then keeps the rows that equal it. Nulls stay null (never 0); int64 values become numbers.
import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import type { FileMetaData } from 'hyparquet'
import { decompress } from 'fzstd'
import type { Snapshot } from './snapshot'
import type { Row } from './types'

/** The export and the gather write zstd; hyparquet decodes snappy itself and zstd with fzstd. */
export const compressors = {
  ZSTD: (input: Uint8Array, outputLength: number) => decompress(input, new Uint8Array(outputLength)),
}

export interface Where {
  [column: string]: string | number | boolean | null | (string | number)[]
}

export interface ReadStats {
  groups: number
  read: number
}

interface Opened {
  buf: ArrayBuffer
  meta: FileMetaData
}

const opened = new WeakMap<Snapshot, Map<string, Promise<Opened>>>()

async function open(s: Snapshot, path: string): Promise<Opened> {
  let m = opened.get(s)
  if (!m) opened.set(s, (m = new Map()))
  let p = m.get(path)
  if (!p) {
    p = s.arrayBuffer(path).then((buf) => ({ buf, meta: parquetMetadata(buf) }))
    m.set(path, p)
    p.catch(() => m!.delete(path))
  }
  return p
}

function plain(v: unknown): unknown {
  if (typeof v === 'bigint') return Number(v)
  if (Array.isArray(v)) return v.map(plain)
  return v
}

/** Whether a row group's statistics allow `want` in column `col` (no statistics: it might). */
export function groupMayHold(stats: { min_value?: unknown; max_value?: unknown; min?: unknown; max?: unknown; null_count?: unknown } | undefined, want: unknown, rows: number): boolean {
  if (!stats) return true
  const values = Array.isArray(want) ? want : [want]
  if (values.every((v) => v === null)) return stats.null_count === undefined || Number(stats.null_count) > 0
  const lo = plain(stats.min_value ?? stats.min)
  const hi = plain(stats.max_value ?? stats.max)
  if (lo === undefined || hi === undefined || lo === null || hi === null) return !(stats.null_count !== undefined && Number(stats.null_count) === rows)
  return values.some((v) => v !== null && (v as any) >= (lo as any) && (v as any) <= (hi as any))
}

function matches(row: Row, where: Where): boolean {
  for (const [k, want] of Object.entries(where)) {
    const v = row[k]
    if (Array.isArray(want)) {
      if (!(want as unknown[]).includes(v as never)) return false
    } else if (v !== want) return false
  }
  return true
}

/** Rows of a Parquet file of the snapshot, optionally only those equal to `where` (row groups pruned by statistics). */
export async function readRows<T = Row>(s: Snapshot, path: string, where: Where = {}, stats?: ReadStats): Promise<T[]> {
  const { buf, meta } = await open(s, path)
  const out: T[] = []
  let start = 0
  const keys = Object.keys(where)
  if (stats) stats.groups += meta.row_groups.length
  for (const rg of meta.row_groups) {
    const n = Number(rg.num_rows)
    const end = start + n
    const keep = keys.every((k) => {
      const col = rg.columns.find((c) => c.meta_data?.path_in_schema.join('.') === k)
      return groupMayHold(col?.meta_data?.statistics as any, where[k], n)
    })
    if (keep && n > 0) {
      if (stats) stats.read++
      const rows = (await parquetReadObjects({ file: buf, metadata: meta, rowStart: start, rowEnd: end, compressors })) as Row[]
      for (const r of rows) {
        for (const k in r) r[k] = plain(r[k])
        if (!keys.length || matches(r, where)) out.push(r as T)
      }
    }
    start = end
  }
  return out
}

/** Number of rows (from the footer, nothing decoded). */
export async function rowCount(s: Snapshot, path: string): Promise<number> {
  return Number((await open(s, path)).meta.num_rows)
}

/** The top-level columns of a Parquet file with their physical type (from the footer, nothing decoded). */
export async function columnsOf(s: Snapshot, path: string): Promise<{ name: string; type: string; logical: string | null }[]> {
  const { meta } = await open(s, path)
  const out: { name: string; type: string; logical: string | null }[] = []
  const schema = meta.schema as { name: string; type?: string; num_children?: number; converted_type?: string; logical_type?: { type?: string } }[]
  // schema[0] is the root; walk its direct children, skipping the descendants of nested ones
  let i = 1
  const skip = (j: number): number => {
    const n = schema[j].num_children ?? 0
    let k = j + 1
    for (let c = 0; c < n; c++) k = skip(k)
    return k
  }
  while (i < schema.length) {
    const e = schema[i]
    out.push({ name: e.name, type: e.num_children ? 'NESTED' : (e.type ?? 'NESTED'), logical: e.converted_type ?? e.logical_type?.type ?? null })
    i = skip(i)
  }
  return out
}
