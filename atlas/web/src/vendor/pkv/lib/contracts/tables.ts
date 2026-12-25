// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/contracts/tables.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * The tables of a vendored contract (tables.json) and the checks of a bundle's tables against it, as
 * `phoskintime bundle verify` makes them: columns and dtypes in the manifest and in the Parquet
 * file, no null in a non-nullable column, and every contract table present or declared missing.
 * Adapted from kinopt-vis `src/lib/contracts/tables.ts` (883f7c7), itself built from this viewer.
 */
import { contractTableDefs } from './generated/tables'
import type { FileEntry, Problem } from '../model/types'

export interface ColumnSpec {
  name: string
  dtype: string
  nullable: boolean
}
export interface TableSpec {
  name: string
  core: boolean
  columns: ColumnSpec[]
}

type Tables = Record<string, { core?: boolean; columns: ColumnSpec[] }>
const CONTRACTS = contractTableDefs as unknown as Record<string, Tables>

export function contractTables(contract: string): TableSpec[] {
  return Object.entries(CONTRACTS[contract] ?? {}).map(([name, t]) => ({ name, core: !!t.core, columns: t.columns }))
}

export function tableSpec(contract: string, name: string): TableSpec | undefined {
  return contractTables(contract).find((t) => t.name === name)
}

/** The manifest's column list of a table: every contract column, with the same dtype. */
export function checkManifestColumns(entry: FileEntry, spec: TableSpec): Problem[] {
  const have = new Map((entry.columns ?? []).map((c) => [c.name, c]))
  const out: Problem[] = []
  for (const c of spec.columns) {
    const m = have.get(c.name)
    if (!m) out.push({ kind: 'columns', path: entry.path, message: `${spec.name}: column “${c.name}” is not listed in the manifest` })
    else if (m.dtype !== c.dtype) out.push({ kind: 'dtype', path: entry.path, message: `${spec.name}.${c.name}: the manifest says ${m.dtype}, the contract says ${c.dtype}` })
  }
  return out
}

type SchemaElement = { name: string; type?: string; converted_type?: string; logical_type?: { type?: string }; num_children?: number }

function parquetDtype(el: SchemaElement): string | null {
  switch (el.type) {
    case 'DOUBLE':
      return 'float64'
    case 'FLOAT':
      return 'float32'
    case 'INT64':
      return !el.logical_type?.type || el.logical_type.type === 'INTEGER' ? 'int64' : null
    case 'INT32':
      return !el.logical_type?.type || el.logical_type.type === 'INTEGER' ? 'int32' : null
    case 'BOOLEAN':
      return 'bool'
    case 'BYTE_ARRAY':
      return el.logical_type?.type === 'STRING' || el.converted_type === 'UTF8' ? 'string' : null
    default:
      return null
  }
}

export interface ParquetMetaLike {
  schema: SchemaElement[]
  row_groups: { columns: { meta_data?: { path_in_schema: string[]; statistics?: { null_count?: bigint | number } } }[] }[]
}

/** The Parquet file of a table: columns, dtypes, and nulls (from the column chunks' null counts). Unknown columns are ignored. */
export function checkParquetSchema(meta: ParquetMetaLike, entry: FileEntry, spec: TableSpec): Problem[] {
  const leaves = new Map(meta.schema.filter((e) => !e.num_children).map((e) => [e.name, e]))
  const nulls = new Map<string, number>()
  for (const rg of meta.row_groups)
    for (const c of rg.columns) {
      const md = c.meta_data
      if (md?.statistics?.null_count !== undefined) nulls.set(md.path_in_schema[0], (nulls.get(md.path_in_schema[0]) ?? 0) + Number(md.statistics.null_count))
    }
  const out: Problem[] = []
  for (const c of spec.columns) {
    const el = leaves.get(c.name)
    if (!el) {
      out.push({ kind: 'columns', path: entry.path, message: `${spec.name}: column “${c.name}” is missing from the Parquet file` })
      continue
    }
    if (parquetDtype(el) !== c.dtype) out.push({ kind: 'dtype', path: entry.path, message: `${spec.name}.${c.name}: Parquet type ${el.logical_type?.type ?? el.converted_type ?? el.type} is not the contract dtype ${c.dtype}` })
    const n = nulls.get(c.name) ?? 0
    if (!c.nullable && n > 0) out.push({ kind: 'nullability', path: entry.path, message: `${spec.name}.${c.name} is not nullable but has ${n} null value(s)` })
  }
  return out
}
