// DuckDB-WASM for the SQL page, loaded only there, from this site's own copy (./wasm/duckdb/, see copy-assets.mjs).
// Bundle choice follows duckdb-wasm's selectBundle: coi when the page is cross-origin isolated, else eh, else mvp.
// This DuckDB-WASM build has no Parquet reader of its own (it would load the parquet extension from DuckDB's
// extension server, another origin, which the site never contacts). So every Parquet table is read by the site's own
// reader from bytes already checked against atlas.json and handed to DuckDB as an Arrow table, one table per file,
// named after its path. Extension install and autoload are off; one statement at a time, read-only keywords only.
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm'
import type { Snapshot } from '../data/snapshot'
import { readRows, columnsOf } from '../data/parquet'

export interface DuckState {
  db: AsyncDuckDB
  conn: AsyncDuckDBConnection
  bundle: string
  views: { name: string; path: string; bytes: number }[]
}

export const viewName = (path: string) => path.replace(/\.parquet$/, '').replace(/[^A-Za-z0-9]+/g, '_')

const ALLOWED = /^(select|with|describe|show|explain|summarize|from|pragma\s+(table_info|show_tables|version|database_size|storage_info))\b/i

/** Why a statement is refused, or null if it may run. */
export function refuse(sql: string): string | null {
  const s = sql.trim().replace(/;\s*$/, '')
  if (!s) return 'Empty query.'
  if (/;/.test(s.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, ''))) return 'One statement at a time.'
  if (!ALLOWED.test(s.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, ''))) return 'Read-only queries only: SELECT, WITH, FROM, DESCRIBE, SHOW, SUMMARIZE, EXPLAIN or an informational PRAGMA.'
  if (/\b(read_csv|read_json|read_parquet|read_text|read_blob|parquet_scan|glob|httpfs|attach|install|load|copy)\b/i.test(s)) return 'Queries read the registered views only (no file or URL functions).'
  return null
}

export async function startDuck(snap: Snapshot, base: string, onProgress: (msg: string) => void): Promise<DuckState> {
  const duckdb = await import('@duckdb/duckdb-wasm')
  const at = (f: string) => new URL(`wasm/duckdb/${f}`, base).href
  const bundles = {
    mvp: { mainModule: at('duckdb-mvp.wasm'), mainWorker: at('duckdb-browser-mvp.worker.js') },
    eh: { mainModule: at('duckdb-eh.wasm'), mainWorker: at('duckdb-browser-eh.worker.js') },
    coi: { mainModule: at('duckdb-coi.wasm'), mainWorker: at('duckdb-browser-coi.worker.js'), pthreadWorker: at('duckdb-browser-coi.pthread.worker.js') },
  }
  const pick = await duckdb.selectBundle(bundles)
  const name = pick.mainModule.includes('-coi') ? 'coi' : pick.mainModule.includes('-eh') ? 'eh' : 'mvp'
  onProgress(`Starting DuckDB (${name} bundle)…`)
  const worker = new Worker(pick.mainWorker!)
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  await db.instantiate(pick.mainModule, pick.pthreadWorker)
  await db.open({ filesystem: { forceFullHTTPReads: duckdb.isFirefox(), allowFullHTTPReads: true }, query: { castBigIntToDouble: false } })
  const conn = await db.connect()
  for (const q of ['SET autoinstall_known_extensions = false', 'SET autoload_known_extensions = false']) await conn.query(q).catch(() => undefined)
  const views: DuckState['views'] = []
  const arrow = await import('apache-arrow')
  const files = snap.atlas.files.filter((f) => f.path.endsWith('.parquet'))
  for (const [i, f] of files.entries()) {
    onProgress(`Checking and loading ${f.path} (${i + 1} of ${files.length})…`)
    const v = viewName(f.path)
    const cols = await columnsOf(snap, f.path)
    const rows = await readRows<Record<string, unknown>>(snap, f.path)
    if (!rows.length) {
      await conn.query(`CREATE TABLE "${v}" (${cols.map((c) => `"${c.name.replace(/"/g, '""')}" ${sqlType(c.type, c.logical)}`).join(', ')})`)
    } else {
      const vectors: Record<string, any> = {}
      for (const c of cols) vectors[c.name] = column(arrow, rows.map((r) => (r[c.name] === undefined ? null : r[c.name])), c.type)
      await conn.insertArrowTable(new arrow.Table(vectors), { name: v, create: true })
    }
    views.push({ name: v, path: f.path, bytes: f.bytes })
  }
  await conn.query('SET enable_external_access = false').catch(() => undefined)
  await conn.query('SET lock_configuration = true').catch(() => undefined)
  return { db, conn, bundle: name, views }
}

/** The SQL type of an empty table's column, from its Parquet physical type. */
function sqlType(type: string, logical: string | null): string {
  if (type === 'BOOLEAN') return 'BOOLEAN'
  if (type === 'INT32') return logical === 'DATE' ? 'DATE' : 'INTEGER'
  if (type === 'INT64') return /TIMESTAMP/.test(logical ?? '') ? 'TIMESTAMP' : 'BIGINT'
  if (type === 'FLOAT') return 'REAL'
  if (type === 'DOUBLE') return 'DOUBLE'
  return 'VARCHAR'
}

/** Validity bitmap (bit i set when value i is not null) and the null count. */
function validity(values: unknown[]): { bitmap: Uint8Array; nulls: number } {
  const bitmap = new Uint8Array(Math.ceil(values.length / 8))
  let nulls = 0
  values.forEach((v, i) => {
    if (v === null) nulls++
    else bitmap[i >> 3] |= 1 << (i & 7)
  })
  return { bitmap, nulls }
}

/** An Arrow vector for one column, built from its buffers (apache-arrow's builders compile code with new Function,
 *  which the site's Content-Security-Policy forbids). INT64 values arrive as numbers (exact up to 2^53); nested values,
 *  bytes and dates as text. */
export function column(arrow: typeof import('apache-arrow'), values: unknown[], type: string) {
  const nn = values.filter((x) => x !== null)
  const all = (f: (x: unknown) => boolean) => nn.length > 0 && nn.every(f)
  const { bitmap, nulls } = validity(values)
  const length = values.length
  const numeric = type === 'INT32' || type === 'INT64' || type === 'FLOAT' || type === 'DOUBLE'
  if (all((x) => typeof x === 'boolean') || (type === 'BOOLEAN' && nn.length === 0)) {
    const data = new Uint8Array(Math.ceil(length / 8))
    values.forEach((v, i) => {
      if (v === true) data[i >> 3] |= 1 << (i & 7)
    })
    return arrow.makeVector(arrow.makeData({ type: new arrow.Bool(), length, nullCount: nulls, nullBitmap: bitmap, data }))
  }
  if (all((x) => typeof x === 'number') || (numeric && nn.length === 0)) {
    if (type === 'INT32' && nn.every((x) => Number.isInteger(x))) return arrow.makeVector(arrow.makeData({ type: new arrow.Int32(), length, nullCount: nulls, nullBitmap: bitmap, data: Int32Array.from(values, (v) => (v === null ? 0 : (v as number))) }))
    return arrow.makeVector(arrow.makeData({ type: new arrow.Float64(), length, nullCount: nulls, nullBitmap: bitmap, data: Float64Array.from(values, (v) => (v === null ? 0 : (v as number))) }))
  }
  const enc = new TextEncoder()
  const parts = values.map((x) => (x === null ? new Uint8Array(0) : enc.encode(typeof x === 'string' ? x : x instanceof Date ? x.toISOString() : x instanceof Uint8Array ? Array.from(x, (b) => b.toString(16).padStart(2, '0')).join('') : JSON.stringify(x))))
  const valueOffsets = new Int32Array(length + 1)
  parts.forEach((p, i) => (valueOffsets[i + 1] = valueOffsets[i] + p.length))
  const data = new Uint8Array(valueOffsets[length])
  parts.forEach((p, i) => data.set(p, valueOffsets[i]))
  return arrow.makeVector(arrow.makeData({ type: new arrow.Utf8(), length, nullCount: nulls, nullBitmap: bitmap, valueOffsets, data }))
}

export async function run(st: DuckState, sql: string, limit = 1000): Promise<{ cols: string[]; rows: Record<string, unknown>[]; total: number }> {
  const r = await st.conn.query(sql.trim().replace(/;\s*$/, ''))
  const cols = r.schema.fields.map((f) => f.name)
  const rows: Record<string, unknown>[] = []
  const n = Math.min(r.numRows, limit)
  for (let i = 0; i < n; i++) {
    const o = r.get(i)!.toJSON() as Record<string, unknown>
    for (const k of cols) {
      const v = o[k]
      if (typeof v === 'bigint') o[k] = Number.isSafeInteger(Number(v)) ? Number(v) : v.toString()
      else if (v !== null && typeof v === 'object' && !(v instanceof Date)) o[k] = JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x))
    }
    rows.push(o)
  }
  return { cols, rows, total: r.numRows }
}
