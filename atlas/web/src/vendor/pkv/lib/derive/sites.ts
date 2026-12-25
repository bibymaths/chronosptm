// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/sites.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** Fit per state and per time point, and which observations a run had (best fit; nulls are gaps). */
import type { Table } from '../model/types'
import { num, str } from '../transforms/table'
import { mean, pearson } from '../transforms/stats'
import { bestRows, type GofPoint } from './trajectories'

const groupBy = <T>(xs: T[], key: (x: T) => string | number) => {
  const m = new Map<string | number, T[]>()
  for (const x of xs) (m.get(key(x)) ?? m.set(key(x), []).get(key(x))!).push(x)
  return m
}

function stats(p: GofPoint[]) {
  const r = p.map((x) => x.resid)
  const bias = mean(r)
  return {
    n: p.length,
    bias,
    signedSum: r.reduce((a, v) => a + v, 0),
    mae: mean(r.map(Math.abs)),
    rmse: Math.sqrt(mean(r.map((v) => v * v))),
    variance: mean(r.map((v) => (v - bias) ** 2)),
  }
}

/** One row per state, worst RMSE first; R² is the squared Pearson r, as everywhere in the viewer. */
export function siteFit(points: GofPoint[]) {
  return [...groupBy(points, (p) => p.state).values()]
    .map((p) => ({ state: p[0].state, layer: p[0].layer, protein: p[0].protein, ...stats(p), r2: p.length > 1 ? pearson(p.map((x) => x.obs), p.map((x) => x.pred)) ** 2 : NaN }))
    .sort((a, b) => b.rmse - a.rmse)
}

export function timeFit(points: GofPoint[]) {
  return [...groupBy(points, (p) => p.time).values()].map((p) => ({ time: p[0].time, ...stats(p) })).sort((a, b) => a.time - b.time)
}

/** Which (state, time) rows of the best fit carry an observation, and the observed range per state. */
export function coverage(t: Table) {
  const ST = str(t, 'state'), L = str(t, 'layer'), P = str(t, 'protein'), T = num(t, 'time'), O = num(t, 'value_obs')
  const rows = Array.from(bestRows(t), (i) => ({ state: ST[i]!, layer: L[i]!, protein: P[i]!, time: T[i], value: O[i], observed: Number.isFinite(O[i]) }))
  const states = [...groupBy(rows, (r) => r.state).values()].map((r) => {
    const v = r.filter((x) => x.observed).map((x) => x.value)
    return { state: r[0].state, layer: r[0].layer, protein: r[0].protein, times: r.length, observed: v.length, missing: r.length - v.length, min: v.length ? Math.min(...v) : null, mean: v.length ? mean(v) : null, max: v.length ? Math.max(...v) : null }
  })
  return { states, cells: rows.map((r) => ({ state: r.state, layer: r.layer, time: r.time, observed: r.observed })) }
}
