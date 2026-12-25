// COMPUTED BY THE ATLAS: "remove regulator X" for KinOpt (kinase → site) and TFOpt (TF → mRNA).
// It is offered only where the tool's own estimate is the sum of its own contributions, checked here per target and
// time to the bound below; then "without X" = estimate − X's contribution, with every other number held as fitted
// (no refit, no new model). A target with any time that fails, or any null, is not offered.
export const ADDITIVITY_BOUND = 1e-12
export const ADDITIVITY_RULE = `|estimate − Σ contributions| ≤ ${ADDITIVITY_BOUND}·max(1, |estimate|) at every time of the target`

export interface Est {
  target: string
  time: number
  value: number | null
}
export interface Contrib {
  target: string
  regulator: string
  time: number
  contribution: number | null
}

export interface TargetCheck {
  target: string
  ok: boolean
  times: number
  maxAbs: number | null
  reason: string | null
}

const tk = (t: number) => (Math.round(t * 1e9) / 1e9).toString()

export function checkAdditivity(est: Est[], contrib: Contrib[]): Map<string, TargetCheck> {
  const sums = new Map<string, { sum: number; nulls: number }>()
  for (const c of contrib) {
    const k = `${c.target}\u0000${tk(c.time)}`
    let s = sums.get(k)
    if (!s) sums.set(k, (s = { sum: 0, nulls: 0 }))
    if (c.contribution === null || c.contribution === undefined || Number.isNaN(c.contribution)) s.nulls++
    else s.sum += c.contribution
  }
  const out = new Map<string, TargetCheck>()
  const seen = new Set<string>()
  for (const e of est) {
    const k = `${e.target}\u0000${tk(e.time)}`
    seen.add(k)
    let t = out.get(e.target)
    if (!t) out.set(e.target, (t = { target: e.target, ok: true, times: 0, maxAbs: 0, reason: null }))
    t.times++
    const s = sums.get(k)
    const fail = (why: string) => {
      if (t!.ok) t!.reason = why
      t!.ok = false
    }
    if (e.value === null || e.value === undefined || Number.isNaN(e.value)) {
      fail(`the estimate at time ${e.time} is null`)
      continue
    }
    if (!s) {
      fail(`no contribution at time ${e.time}`)
      continue
    }
    if (s.nulls) {
      fail(`a contribution at time ${e.time} is null`)
      continue
    }
    const d = Math.abs(e.value - s.sum)
    t.maxAbs = Math.max(t.maxAbs ?? 0, d)
    if (!(d <= ADDITIVITY_BOUND * Math.max(1, Math.abs(e.value)))) fail(`at time ${e.time} the estimate differs from the sum of contributions by ${d.toExponential(3)}`)
  }
  for (const c of contrib) {
    const k = `${c.target}\u0000${tk(c.time)}`
    if (seen.has(k)) continue
    let t = out.get(c.target)
    if (!t) out.set(c.target, (t = { target: c.target, ok: true, times: 0, maxAbs: null, reason: null }))
    if (t.ok) t.reason = `a contribution at time ${c.time} has no estimate`
    t.ok = false
  }
  return out
}

export interface Removed {
  target: string
  regulator: string
  time: number
  estimate: number
  contribution: number
  without: number
}

/**
 * estimate − contribution of `regulator`, at every time of `target` (call only where checkAdditivity passed). null when
 * the regulator has no contribution row at one of the target's times: then "without it" is not offered.
 */
export function removeRegulator(est: Est[], contrib: Contrib[], target: string, regulator: string): Removed[] | null {
  const c = new Map(contrib.filter((x) => x.target === target && x.regulator === regulator).map((x) => [tk(x.time), x.contribution]))
  const es = est.filter((e) => e.target === target).sort((a, b) => a.time - b.time)
  const out: Removed[] = []
  for (const e of es) {
    const ci = c.get(tk(e.time))
    if (e.value === null || ci === null || ci === undefined) return null
    out.push({ target, regulator, time: e.time, estimate: e.value, contribution: ci, without: e.value - ci })
  }
  return out
}
