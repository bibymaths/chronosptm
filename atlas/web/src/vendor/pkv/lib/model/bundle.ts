// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/model/bundle.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import { applyContract, ContractError } from '../contracts/index'
import { parseNpy } from '../io/npy'
import { decodeTable } from '../workers/client'
import type { DataSource } from '../sources/types'
import { enqueueRender } from '../ui/renderQueue'
import { selectRows, str, where } from '../transforms/table'
import { inspectBundle, type Inspection } from './check'
import type { BundleMeta, FileCheck, FileEntry, NpyArray, Problem, Table, VerifyState } from './types'

/** Tables a multi-condition bundle splits by its `condition` column. */
/** Tables whose rows belong to one condition: trajectories (1.2); kinase_activity and steady_state (1.5). A table
 * without a condition column (older schemas) is shared by every condition and is not split. */
/** Tables whose State series (1.4 state_pattern not null) are left out of what panels see: they draw site
 * marginals, and a State series is never merged into one. tableAll keeps them (the time series draws them apart). */
const MARGINAL_ONLY = new Set(['trajectories', 'trajectories_dense'])

export const SPLIT_BY_CONDITION = new Set(['trajectories', 'trajectories_dense', 'kinase_activity', 'steady_state'])

/** The bundle fails its checks: refused unless the caller opens it unverified. */
export class BundleRefused extends Error {
  constructor(readonly label: string, readonly problems: Problem[]) {
    super(`${label} was refused: ${problems.length} integrity problem${problems.length === 1 ? '' : 's'}.`)
  }
}

/** An opened bundle: validated manifest, adapted metadata, checked files, lazy table/array access. */
export class LoadedBundle {
  private tables = new Map<string, Promise<Table>>()
  private arrays = new Map<string, Promise<NpyArray>>()
  readonly verifyState: VerifyState
  readonly checks: FileCheck[]
  readonly problems: Problem[]
  readonly warnings: string[]
  /** Files present in the source but not listed in the manifest. */
  readonly unlisted: string[]
  /**
   * The condition the condition-split tables are read for (schema 1.2, a run with a conditions table): every
   * panel sees one condition, never several mixed on one line. null when the bundle has no conditions.
   */
  private selected: string | null = null

  constructor(
    readonly source: DataSource,
    readonly meta: BundleMeta,
    readonly contract: string,
    readonly draft: boolean,
    readonly notices: string[],
    inspection: Inspection,
  ) {
    const listed = new Set(meta.files.map((f) => f.path).concat('manifest.json'))
    this.unlisted = source.list().filter((p) => !listed.has(p))
    this.checks = inspection.checks
    this.problems = inspection.problems
    this.warnings = inspection.warnings
    this.verifyState = inspection.problems.length ? 'unverified' : 'verified'
    this.selected = meta.conditions[0]?.id ?? null
  }

  /** Condition ids in table order (empty: one implicit condition). */
  get conditionIds(): string[] {
    return this.meta.conditions.map((c) => c.id)
  }

  /** The condition panels see: the one asked for when the bundle has it, otherwise the first. */
  get condition(): string | null {
    return this.selected
  }

  setCondition(id: string | null): string | null {
    const ids = this.conditionIds
    this.selected = ids.length ? (id && ids.includes(id) ? id : ids[0]) : null
    return this.selected
  }

  /** Check and open. Problems throw BundleRefused unless `unverified`; manifest and version errors always refuse. */
  static async open(source: DataSource, opts: { unverified?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<LoadedBundle> {
    let manifest: unknown
    try {
      manifest = JSON.parse(new TextDecoder().decode(await source.read('manifest.json')))
    } catch (e) {
      throw new ContractError(`manifest.json could not be read: ${(e as Error).message}`, 'unreadable')
    }
    const r = applyContract(manifest)
    const inspection = await inspectBundle(source, r.meta, r.contract, r.draft, opts.onProgress)
    if (inspection.problems.length && !opts.unverified) throw new BundleRefused(source.label, inspection.problems)
    return new LoadedBundle(source, r.meta, r.contract, r.draft, r.notices, inspection)
  }

  get label(): string {
    return this.source.label
  }

  tableEntry(name: string): FileEntry | undefined {
    return this.meta.files.find((f) => f.kind === 'table' && f.table === name)
  }

  hasTable(name: string, columns: string[] = []): boolean {
    const e = this.tableEntry(name)
    if (!e) return false
    const have = new Set((e.columns ?? []).map((c) => c.name))
    return columns.every((c) => have.has(c))
  }

  arrayEntry(name: string): FileEntry | undefined {
    return this.meta.files.find((f) => f.kind === 'array' && f.array?.name === name)
  }

  /** Reason from the manifest's missing/skipped lists, if any, for an artifact. */
  missingReason(artifact: string): string | null {
    const m = [...this.meta.missing, ...this.meta.skipped].find((x) => x.artifact === artifact || x.artifact.startsWith(artifact + ':'))
    return m ? m.reason : null
  }

  /**
   * Decoded table (cached). In the browser each caller is resolved in its own frame (render
   * queue), so panels waiting on the same table render one after another instead of in one
   * long synchronous update.
   */
  table(name: string): Promise<Table> {
    const p = this.tableRaw(name)
    if (typeof window === 'undefined') return p
    return p.then((t) => new Promise<Table>((res) => enqueueRender(() => res(t))))
  }

  /**
   * Start decoding a table in the worker without waiting for it (most panels read
   * `trajectories`; decoding it while the user looks at the overview makes the first panel
   * they open faster). Errors surface when a panel asks for the table.
   */
  prefetch(name: string): void {
    if (this.tableEntry(name)) this.tableRaw(name).catch(() => {})
  }

  /**
   * A table as panels see it: the tables of SPLIT_BY_CONDITION of a multi-condition bundle hold the rows of the
   * selected condition only (tableAll gives every row).
   */
  private tableRaw(name: string): Promise<Table> {
    const cond = SPLIT_BY_CONDITION.has(name) ? this.selected : null
    const marginal = MARGINAL_ONLY.has(name)
    if (cond === null && !marginal) return this.tableAll_(name)
    const key = `${name}\u0000${cond ?? ''}\u0000view`
    let p = this.tables.get(key)
    if (!p) {
      p = this.tableAll_(name).then((t) => {
        const c = cond !== null && 'condition' in t.columns ? str(t, 'condition') : null
        const sp = marginal && 'state_pattern' in t.columns ? str(t, 'state_pattern') : null
        if (!c && !(sp && sp.some((x) => x !== null))) return t
        return selectRows(t, where(t, (i) => (!c || c[i] === cond) && (!sp || sp[i] === null)), name)
      })
      this.tables.set(key, p)
    }
    return p
  }

  /** Every row of a table, whatever condition is selected (cached). */
  tableAll(name: string): Promise<Table> {
    const p = this.tableAll_(name)
    if (typeof window === 'undefined') return p
    return p.then((t) => new Promise<Table>((res) => enqueueRender(() => res(t))))
  }

  private tableAll_(name: string): Promise<Table> {
    let p = this.tables.get(name)
    if (!p) {
      const e = this.tableEntry(name)
      if (!e) return Promise.reject(new Error(`table ${name} is not in this bundle`))
      p = this.source.read(e.path).then((buf) => decodeTable(buf, name, e.path, e))
      this.tables.set(name, p)
    }
    return p
  }

  array(name: string): Promise<NpyArray> {
    let p = this.arrays.get(name)
    if (!p) {
      const e = this.arrayEntry(name)
      if (!e) return Promise.reject(new Error(`array ${name} is not in this bundle`))
      p = this.source.read(e.path).then(parseNpy)
      this.arrays.set(name, p)
    }
    return p
  }

  async text(path: string): Promise<string> {
    return new TextDecoder().decode(await this.source.read(path))
  }
}
