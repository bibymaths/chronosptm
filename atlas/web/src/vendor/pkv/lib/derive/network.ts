// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/network.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** The kinase → site network of a stored weight matrix: a description of W, not a knockout effect. */
import type { NpyArray, Table } from '../model/types'
import { num, str } from '../transforms/table'

export interface Edge {
  site: string
  kinase: string
  weight: number
}

export function edgesOf(w: NpyArray, labels: Table, matrix: string): Edge[] {
  const M = str(labels, 'matrix'), A = num(labels, 'axis'), P = num(labels, 'position'), L = str(labels, 'label')
  const names: string[][] = [[], []]
  for (let i = 0; i < labels.rows; i++) if (M[i] === matrix) names[A[i]][P[i]] = L[i]!
  const [R, C] = w.shape
  const out: Edge[] = []
  for (let i = 0; i < R; i++)
    for (let j = 0; j < C; j++) {
      const v = Number(w.data[w.fortranOrder ? j * R + i : i * C + j])
      if (v !== 0) out.push({ site: names[0][i] ?? String(i), kinase: names[1][j] ?? String(j), weight: v })
    }
  return out
}

/** Load: Σ|weight| over a kinase's sites. Breadth: how many sites it has an edge to. */
export function kinaseLoad(edges: Edge[]) {
  const m = new Map<string, { kinase: string; load: number; breadth: number }>()
  for (const e of edges) {
    const k = m.get(e.kinase) ?? m.set(e.kinase, { kinase: e.kinase, load: 0, breadth: 0 }).get(e.kinase)!
    k.load += Math.abs(e.weight)
    k.breadth++
  }
  return [...m.values()].sort((a, b) => b.load - a.load || a.kinase.localeCompare(b.kinase))
}
