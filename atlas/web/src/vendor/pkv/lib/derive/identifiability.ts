// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/identifiability.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Reading the identifiability columns of contract 1.1 (`parameters.identifiability_label`,
 * `status`, `value_data_only`, `profile_lower`, `profile_upper`).
 *
 * Only "estimate (two-sided)" is an estimate, and not when the label or the status says the fitted
 * value is set by the prior (PhosKinTime's parameter_status rule). An interval end is a limit only
 * where the data-only profile crosses its threshold: a flat side is stored as the optimiser bound
 * (or null), and a side that was not assessed is null.
 */
import type { Table } from '../model/types'
import { num, str } from '../transforms/table'

export const PROFILE_KINDS = ['estimate (two-sided)', 'upper limit only', 'lower limit only', 'not identifiable (flat)', 'not assessed'] as const
export type IdentKind = (typeof PROFILE_KINDS)[number] | 'other' | 'not recorded'
/** limit: a threshold crossing; none: the data set no limit on this side; unknown: not assessed or not recorded. */
export type EndKind = 'limit' | 'none' | 'unknown'

export interface Identifiability {
  /** The label exactly as the bundle has it. */
  label: string | null
  status: string | null
  kind: IdentKind
  /** Parenthesised qualifiers of a profile label, e.g. "approximate: near-converged". */
  qualifiers: string[]
  setByPrior: boolean
  isEstimate: boolean
  lowerEnd: EndKind
  upperEnd: EndKind
}

const PRIOR = 'fitted value set by the prior'
/** PhosKinTime's BOUND_TOUCH_LOG: a profile end within this log distance of the box bound lies on it. */
const BOUND_TOUCH_LOG = 1e-6

const onBound = (v: number, bound: number | null) => bound !== null && bound > 0 && v > 0 && Math.abs(Math.log(v / bound)) <= BOUND_TOUCH_LOG

export function parseIdentifiability(x: { label: string | null; status: string | null; lower: number | null; upper: number | null; boxLower: number | null; boxUpper: number | null }): Identifiability {
  const label = x.label
  const head = (label ?? '').split(';')[0].trim()
  const known = PROFILE_KINDS.find((k) => head === k || head.startsWith(`${k} (`))
  const kind: IdentKind = label === null ? 'not recorded' : (known ?? 'other')
  const qualifiers = known ? [...head.slice(known.length).matchAll(/\(([^()]*)\)/g)].map((m) => m[1]) : []
  const setByPrior = [label, x.status].some((t) => t?.includes(PRIOR))
  const fromValue = (v: number | null, bound: number | null): EndKind => (v === null ? 'unknown' : onBound(v, bound) ? 'none' : 'limit')
  const end = (side: 'lower' | 'upper'): EndKind => {
    const v = x[side]
    const bound = side === 'lower' ? x.boxLower : x.boxUpper
    if (kind === 'other') return fromValue(v, bound)
    if (kind === 'not assessed' || kind === 'not recorded' || qualifiers.includes(`${side} side not assessed`)) return 'unknown'
    if (kind === 'not identifiable (flat)' || kind === (side === 'lower' ? 'upper limit only' : 'lower limit only')) return 'none'
    return v === null ? 'unknown' : 'limit'
  }
  return { label, status: x.status, kind, qualifiers, setByPrior, isEstimate: kind === 'estimate (two-sided)' && !setByPrior, lowerEnd: end('lower'), upperEnd: end('upper') }
}

export interface ParameterIdentifiability extends Identifiability {
  name: string
  group: string | null
  /** The fitted value (data and prior). */
  value: number
  /** The data-only optimum. */
  valueDataOnly: number | null
  profileLower: number | null
  profileUpper: number | null
  boxLower: number | null
  boxUpper: number | null
}

export const IDENTIFIABILITY_COLUMNS = ['name', 'value', 'sample_id', 'identifiability_label', 'status', 'value_data_only', 'profile_lower', 'profile_upper']

/** The best-fit rows of a 1.1 `parameters` table; empty when the table lacks the columns. */
export function parameterIdentifiability(t: Table): ParameterIdentifiability[] {
  if (IDENTIFIABILITY_COLUMNS.some((c) => !t.columns[c])) return []
  const sid = str(t, 'sample_id'), N = str(t, 'name'), L = str(t, 'identifiability_label'), S = str(t, 'status')
  const G = t.columns.group ? str(t, 'group') : null
  const numbers = (c: string) => (t.columns[c] ? num(t, c) : null)
  const V = numbers('value')!, D = numbers('value_data_only')!, PL = numbers('profile_lower')!, PU = numbers('profile_upper')!
  const BL = numbers('lower'), BU = numbers('upper')
  const at = (a: Float64Array | null, i: number) => (a && Number.isFinite(a[i]) ? a[i] : null)
  const out: ParameterIdentifiability[] = []
  for (let i = 0; i < t.rows; i++) {
    if (sid[i] !== 'best') continue
    const lower = at(PL, i), upper = at(PU, i), boxLower = at(BL, i), boxUpper = at(BU, i)
    out.push({ ...parseIdentifiability({ label: L[i], status: S[i], lower, upper, boxLower, boxUpper }), name: N[i]!, group: G?.[i] ?? null, value: V[i], valueDataOnly: at(D, i), profileLower: lower, profileUpper: upper, boxLower, boxUpper })
  }
  return out
}

/** True when the run recorded at least one label (a run without profiles records none). */
export const hasLabels = (rows: Identifiability[]) => rows.some((r) => r.label !== null)

/** How many parameters are estimates, and how many carry each kind. */
export function summarise(rows: Identifiability[]) {
  const counts = new Map<IdentKind, number>()
  for (const r of rows) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1)
  return {
    total: rows.length,
    estimates: rows.filter((r) => r.isEstimate).length,
    setByPrior: rows.filter((r) => r.setByPrior).length,
    counts: [...PROFILE_KINDS, 'other' as const, 'not recorded' as const].filter((k) => counts.has(k)).map((k) => ({ kind: k, n: counts.get(k)! })),
  }
}
