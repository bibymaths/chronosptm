// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/contributions.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * What each kinase contributes to a site's drive: S_site(t) = Σ_k W(site, k) · drive_k(t), where
 * drive_k is the bundle's kinase_activity in its `rhs_pchip` representation (c_k · K(t)). This is the
 * assignment rule `S_<site>` of the run's SBML model; parity with libroadrunner on all four model
 * families is tested (tests/unit/contributions.test.ts).
 */
import type { Edge } from './network'

export interface Activity {
  kinase: string
  time: number
  value: number
}

export function contributions(edges: Edge[], activity: Activity[], site: string) {
  const mine = edges.filter((e) => e.site === site)
  const weight = new Map(mine.map((e) => [e.kinase, e.weight]))
  const rows = activity.filter((a) => weight.has(a.kinase)).map((a) => ({ kinase: a.kinase, time: a.time, weight: weight.get(a.kinase)!, value: weight.get(a.kinase)! * a.value }))
  const byTime = new Map<number, number[]>()
  for (const r of rows) (byTime.get(r.time) ?? byTime.set(r.time, []).get(r.time)!).push(r.value)
  // a total only where every contributing kinase has a value: a gap is never counted as zero
  const total: { time: number; value: number }[] = []
  let missing = 0
  for (const [time, v] of [...byTime].sort((a, b) => a[0] - b[0])) {
    if (v.length === weight.size && v.every(Number.isFinite)) total.push({ time, value: v.reduce((a, b) => a + b, 0) })
    else missing++
  }
  return { kinases: [...weight.keys()], rows: rows.filter((r) => Number.isFinite(r.value)), total, missing }
}

/** Bands of a stacked area: positive contributions stack upwards from 0, negative ones downwards. */
export function stack<T extends Activity>(rows: T[]): (T & { y1: number; y2: number })[] {
  const up = new Map<number, number>(), down = new Map<number, number>()
  return rows.map((r) => {
    const base = r.value >= 0 ? up : down
    const y1 = base.get(r.time) ?? 0
    base.set(r.time, y1 + r.value)
    return { ...r, y1, y2: y1 + r.value }
  })
}
