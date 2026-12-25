// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/model/check.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Inspect a bundle before it opens: every listed file present with its sha256 and size, every table
 * against the contract, every contract table present or declared missing, and the parameter and
 * state order hashes. Problems refuse the bundle unless it is opened unverified.
 */
import { parquetMetadata } from 'hyparquet'
import { checkManifestColumns, checkParquetSchema, contractTables, tableSpec } from '../contracts/tables'
import { decodeParquet } from '../io/parquet'
import { sha256Hex } from '../io/sha256'
import { spanAsync } from '../perf/spans'
import type { DataSource } from '../sources/types'
import { num, str } from '../transforms/table'
import type { BundleMeta, FileCheck, Problem } from './types'

export interface Inspection {
  checks: FileCheck[]
  problems: Problem[]
  /** Shown, but no reason to refuse. */
  warnings: string[]
}

export async function inspectBundle(source: DataSource, meta: BundleMeta, contract: string, draft: boolean, onProgress?: (done: number, total: number) => void): Promise<Inspection> {
  const checks: FileCheck[] = [], problems: Problem[] = [], warnings: string[] = []
  const present = new Set(source.list())
  const listed = new Set(meta.files.map((f) => f.path).concat('manifest.json'))
  const unlisted = [...present].filter((p) => !listed.has(p))
  if (unlisted.length) warnings.push(`File(s) not listed in the manifest (ignored): ${unlisted.join(', ')}`)

  const bytes = new Map<string, ArrayBuffer>()
  let done = 0
  for (const f of meta.files) {
    try {
      const data = await source.read(f.path)
      const actual = await spanAsync('sha256', f.path, () => sha256Hex(data))
      const ok = actual === f.sha256
      checks.push({ path: f.path, expected: f.sha256, actual, ok })
      if (!ok) problems.push({ kind: 'sha256', path: f.path, message: `${f.path}: sha256 does not match the manifest` })
      else if (data.byteLength !== f.bytes) problems.push({ kind: 'size', path: f.path, message: `${f.path}: ${data.byteLength} bytes, the manifest says ${f.bytes}` })
      const spec = f.kind === 'table' && f.table ? tableSpec(contract, f.table) : undefined
      if (spec) {
        problems.push(...checkManifestColumns(f, spec))
        try {
          problems.push(...checkParquetSchema(parquetMetadata(data) as never, f, spec))
          if (f.table === 'parameters' || f.table === 'state_index') bytes.set(f.table, data)
        } catch (e) {
          problems.push({ kind: 'columns', path: f.path, message: `${f.path}: not a readable Parquet file (${(e as Error).message})` })
        }
      }
    } catch (e) {
      checks.push({ path: f.path, expected: f.sha256, actual: null, ok: false, error: (e as Error).message })
      problems.push({ kind: 'absent', path: f.path, message: `${f.path} is listed in the manifest but cannot be read` })
    }
    onProgress?.(++done, meta.files.length)
  }

  const have = new Set(meta.files.filter((f) => f.kind === 'table').map((f) => f.table))
  const declared = [...meta.missing, ...meta.skipped].map((x) => x.artifact)
  for (const t of contractTables(contract)) {
    if (have.has(t.name) || declared.some((a) => a === t.name || a.startsWith(`${t.name}:`))) continue
    const message = `Table “${t.name}” is absent and the manifest gives no reason`
    // the frozen draft never required a reason for optional tables
    if (draft) warnings.push(message)
    else problems.push({ kind: 'undeclared', path: `tables/${t.name}.parquet`, message })
  }

  await checkOrder(meta, bytes, problems)
  return { checks, problems, warnings }
}

async function checkOrder(meta: BundleMeta, bytes: Map<string, ArrayBuffer>, problems: Problem[]) {
  const hash = (names: string[]) => sha256Hex(new TextEncoder().encode(names.join('\n')).buffer as ArrayBuffer)
  const check = async (table: string, expected: string, names: (t: Awaited<ReturnType<typeof decodeParquet>>) => string[]) => {
    const data = bytes.get(table)
    if (!data) return
    const path = `tables/${table}.parquet`
    try {
      if ((await hash(names(await decodeParquet(data.slice(0), table, path)))) !== expected)
        problems.push({ kind: 'order', path, message: `${table}: the order of names does not match its hash in the manifest` })
    } catch (e) {
      if (!problems.some((p) => p.path === path)) problems.push({ kind: 'order', path, message: `${table}: the order cannot be checked (${(e as Error).message})` })
    }
  }
  await check('parameters', meta.parameterOrderSha256, (t) => {
    const sid = str(t, 'sample_id'), n = str(t, 'name')
    return n.filter((_, i) => sid[i] === 'best') as string[]
  })
  await check('state_index', meta.stateOrderSha256, (t) => {
    const idx = num(t, 'index'), s = str(t, 'state')
    return Array.from(s.keys()).sort((a, b) => idx[a] - idx[b]).map((i) => s[i]!)
  })
}
