// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/starts.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** Multistart: each start's status, and the spread of every parameter across the starts. */
import type { Table } from '../model/types'
import { num, str, has } from '../transforms/table'

export interface StartRow {
  start: number
  rank: number
  objective: number
  selected: boolean
  /** PhosKinTime's convergence_status when the bundle has it, else converged yes/no. */
  status: string
  accepted: boolean | null
  kkt: number | null
  kktPassed: boolean | null
}

const bools = (t: Table, c: string) => (has(t, c) ? (t.columns[c].values as (boolean | null)[]) : null)

export function startRows(t: Table): StartRow[] {
  const S = num(t, 'start'), O = num(t, 'objective')
  const SEL = bools(t, 'selected')!, C = bools(t, 'converged')!, A = bools(t, 'accepted'), KP = bools(t, 'kkt_passed')
  const CS = has(t, 'convergence_status') ? str(t, 'convergence_status') : null
  const K = has(t, 'kkt_residual') ? num(t, 'kkt_residual') : null
  const rows = Array.from({ length: t.rows }, (_, i) => ({
    start: S[i], objective: O[i], selected: !!SEL[i],
    status: (CS?.[i] ?? (C[i] ? 'converged' : 'not converged')).replace(/_/g, ' '),
    accepted: A?.[i] ?? null, kkt: K && Number.isFinite(K[i]) ? K[i] : null, kktPassed: KP?.[i] ?? null,
  }))
  // starts without an objective (failed) rank last
  return rows.sort((a, b) => (Number.isFinite(a.objective) ? a.objective : Infinity) - (Number.isFinite(b.objective) ? b.objective : Infinity)).map((r, k) => ({ ...r, rank: k + 1 }))
}

export interface Spread {
  name: string
  best: number
  /** each multistart value over the best-fit value */
  ratios: { sample: string; value: number; ratio: number }[]
  /** largest over smallest value across the starts (1: all agree) */
  fold: number
}

/** From the `parameters` table: multistart rows against the best fit, widest spread first. */
export function parameterSpread(t: Table): Spread[] {
  const SID = str(t, 'sample_id'), N = str(t, 'name'), V = num(t, 'value')
  const best = new Map<string, number>()
  for (let i = 0; i < t.rows; i++) if (SID[i] === 'best') best.set(N[i]!, V[i])
  const by = new Map<string, Spread['ratios']>()
  for (let i = 0; i < t.rows; i++) {
    const b = best.get(N[i]!)
    if (!SID[i]?.startsWith('start') || b === undefined || !Number.isFinite(V[i])) continue
    ;(by.get(N[i]!) ?? by.set(N[i]!, []).get(N[i]!)!).push({ sample: SID[i]!, value: V[i], ratio: V[i] / b })
  }
  return [...by].map(([name, ratios]) => {
    const abs = ratios.map((r) => Math.abs(r.value))
    const lo = Math.min(...abs)
    return { name, best: best.get(name)!, ratios, fold: lo > 0 ? Math.max(...abs) / lo : Infinity }
  }).sort((a, b) => b.fold - a.fold)
}
