// COMPUTED BY THE ATLAS: k, the number of fitted parameters of a PhosKinTime run, counted from its bundle's
// parameters table (for AIC/BIC). The rule is stated with the number wherever it is shown.
export const K_RULE =
  'k = the rows of the bundle’s parameters table for scenario “fit” and sample “best” (or the first sample when there is no “best”) whose status does not begin with “fixed” and whose lower and upper bounds differ (a parameter held at one value is not fitted).'

export interface KCount {
  k: number
  total: number
  fixed: number
  sample: string | null
}

type Row = Record<string, unknown>
const s = (v: unknown) => (v === null || v === undefined ? null : String(v))

export function fittedParameterCount(rows: Row[]): KCount {
  const fit = rows.filter((r) => s(r.scenario) === null || s(r.scenario) === 'fit')
  const samples = [...new Set(fit.map((r) => s(r.sample_id)))]
  const sample = samples.includes('best') ? 'best' : (samples[0] ?? null)
  const mine = fit.filter((r) => s(r.sample_id) === sample)
  let k = 0
  for (const r of mine) {
    const st = s(r.status) ?? ''
    const lo = r.lower as number | null | undefined
    const hi = r.upper as number | null | undefined
    const pinned = lo !== null && lo !== undefined && hi !== null && hi !== undefined && lo === hi
    if (!st.startsWith('fixed') && !pinned) k++
  }
  return { k, total: mine.length, fixed: mine.length - k, sample }
}
