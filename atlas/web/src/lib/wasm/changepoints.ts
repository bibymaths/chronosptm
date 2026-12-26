// Change points of series in the browser: atlas-core's cpdust detector (crates/atlas-core/src/changepoint,
// WASM_ABI.md), on the same instance of the module as the similarity search (atlas-core.ts).
import { atlasCore, type AtlasCore } from './atlas-core'

/** One change of level: `at` the first index after it, `from`..`to` the indices it spans. */
export interface Change {
  at: number
  from: number
  to: number
}

export type Penalty = 'mbic' | 'bic'
const PEN_CODE: Record<Penalty, number> = { mbic: 0, bic: 1 }

/** The changes of every series, in the order given, on a given instance of atlas-core. A series of fewer than 3 values
 *  or with a value that is not finite has none: nothing is imputed. */
export function detectWith(core: AtlasCore, series: Float64Array[], pen: Penalty, floor: number): Change[][] {
  // the ABI takes series of one length: one call per length
  const byLength = new Map<number, number[]>()
  series.forEach((y, i) => {
    const same = byLength.get(y.length)
    if (same) same.push(i)
    else byLength.set(y.length, [i])
  })
  const result: Change[][] = series.map(() => [])
  for (const [n, rows] of byLength) {
    const ys = new Float64Array(rows.length * n)
    rows.forEach((row, j) => ys.set(series[row], j * n))
    const { counts, out } = core.detectChanges(ys, rows.length, n, PEN_CODE[pen], floor)
    let k = 0
    rows.forEach((row, j) => {
      for (let c = 0; c < counts[j]; c++, k += 3) result[row].push({ at: out[k], from: out[k + 1], to: out[k + 2] })
    })
  }
  return result
}

/** detectWith on the page's atlas-core; the defaults are the detector's (MBIC, a floor of 0.1 of the range). */
export async function detectBatch(series: Float64Array[], pen: Penalty = 'mbic', floor = 0.1): Promise<Change[][]> {
  if (!series.length) return []
  return detectWith((await atlasCore()).core, series, pen, floor)
}
