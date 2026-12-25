// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/bounds.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** Optimiser bounds per parameter, from the best-fit rows: other samples (multistart) carry none. */
import type { Table } from '../model/types'
import { num, str } from '../transforms/table'
import { bestRows } from './trajectories'

export function bestBounds(t: Table): Map<string, { lo: number; hi: number }> {
  const N = str(t, 'name'), LO = num(t, 'lower'), HI = num(t, 'upper')
  return new Map(Array.from(bestRows(t), (i) => [N[i]!, { lo: LO[i], hi: HI[i] }]))
}
