// The Parquet decoding itself, with hyparquet (zstd with fzstd): it runs in the Parquet worker (parquet.worker.ts), and
// on the page only where the page has no worker or its worker failed (parquet.ts loads this module then). The bytes
// it is given were checked against atlas.json by the page; nothing here hashes them again. The tables are sorted
// (entity_id, study_key, …) in 4096-row groups; a lookup decodes only the row groups whose column statistics (min/max)
// can hold the value asked for, then keeps the rows that equal it. Nulls stay null (never 0); int64 values become
// numbers.
import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import type { FileMetaData } from 'hyparquet'
import { decompress } from 'fzstd'
import type { Row } from './types'

/** The export and the gather write zstd; hyparquet decodes snappy itself and zstd with fzstd. */
export const compressors = {
  ZSTD: (input: Uint8Array, outputLength: number) => decompress(input, new Uint8Array(outputLength)),
}

export interface Where {
  [column: string]: string | number | boolean | null | (string | number)[]
}

/** What a file's footer says, read once when the file is opened (nothing decoded). */
export interface Footer {
  numRows: number
  /** the top-level columns with their physical type */
  columns: { name: string; type: string; logical: string | null }[]
}

export interface Found {
  rows: Row[]
  /** row groups in the file, and how many of them were decoded */
  groups: number
  read: number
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

function footerOf(meta: FileMetaData): Footer {
  const out: Footer['columns'] = []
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
  return { numRows: Number(meta.num_rows), columns: out }
}

/** The open files, by the sha256 of their bytes (the same bytes under any path are one file). */
export class Decoder {
  private files = new Map<string, { buf: ArrayBuffer; meta: FileMetaData; footer: Footer }>()

  open(key: string, buf: ArrayBuffer): Footer {
    let f = this.files.get(key)
    if (!f) {
      const meta = parquetMetadata(buf)
      f = { buf, meta, footer: footerOf(meta) }
      this.files.set(key, f)
    }
    return f.footer
  }

  /** The rows equal to `where` (all rows for {}), decoding only the row groups whose statistics can hold them. */
  async rows(key: string, where: Where): Promise<Found> {
    const f = this.files.get(key)
    if (!f) throw new Error(`the Parquet file ${key} was not opened`)
    const { buf, meta } = f
    const rows: Row[] = []
    const keys = Object.keys(where)
    let start = 0
    let read = 0
    for (const rg of meta.row_groups) {
      const n = Number(rg.num_rows)
      const end = start + n
      const keep = keys.every((k) => {
        const col = rg.columns.find((c) => c.meta_data?.path_in_schema.join('.') === k)
        return groupMayHold(col?.meta_data?.statistics as any, where[k], n)
      })
      if (keep && n > 0) {
        read++
        const got = (await parquetReadObjects({ file: buf, metadata: meta, rowStart: start, rowEnd: end, compressors })) as Row[]
        for (const r of got) {
          for (const k in r) r[k] = plain(r[k])
          if (!keys.length || matches(r, where)) rows.push(r)
        }
      }
      start = end
    }
    return { rows, groups: meta.row_groups.length, read }
  }
}

/** The Parquet worker's messages: open a file (its verified bytes, once), then ask for rows. */
export type DecodeRequest = { id: number; op: 'open'; key: string; buf: ArrayBuffer } | { id: number; op: 'rows'; key: string; where: Where }
export type DecodeReply = { id: number; ok: true; value: Footer | Found } | { id: number; ok: false; message: string }

export async function answer(d: Decoder, m: DecodeRequest): Promise<DecodeReply> {
  try {
    if (m.op === 'open') return { id: m.id, ok: true, value: d.open(m.key, m.buf) }
    if (m.op === 'rows') return { id: m.id, ok: true, value: await d.rows(m.key, m.where) }
    return { id: (m as { id: number }).id, ok: false, message: `unknown request ${JSON.stringify((m as { op?: unknown }).op)}` }
  } catch (e) {
    return { id: m.id, ok: false, message: (e as Error).message }
  }
}
