// The evidence of an edge of the network band: the rows of the snapshot's network/edges.parquet (as ptmweave stored
// them) that join the edge's two entities, in either direction. A node's entity is the network id knobs.json gives its
// species (knobs.species[].entity_id); a node without one has no evidence row. Rows are returned as stored.
import { P, type Atlas } from '../data/atlas'
import type { Edge as NetEdge } from '../data/types'
import type { Knobs } from '../engine/types'
import type { Edge, Graph } from './graph'

/** By node key, the network id of the node's species; null where it has no species or the species no entity. */
export function entityIds(g: Graph, k: Knobs): Map<string, string | null> {
  const bySpecies = new Map(k.species.map((s) => [`${s.kind} ${s.sbml_id}`, s.entity_id]))
  return new Map(g.nodes.map((n) => [n.key, n.sbml_id === null ? null : (bySpecies.get(`${n.kind} ${n.sbml_id}`) ?? null)]))
}

const pair = (a: string, b: string) => (a < b ? `${a}\n${b}` : `${b}\n${a}`)

/** The network's rows by the pair of ids they join (either way round), each pair's rows in the file's order. */
export function indexEvidence(rows: readonly NetEdge[]): Map<string, NetEdge[]> {
  const ix = new Map<string, NetEdge[]>()
  for (const r of rows) {
    const k = pair(r.source_id, r.target_id)
    const same = ix.get(k)
    if (same) same.push(r)
    else ix.set(k, [r])
  }
  return ix
}

/** The rows that join two network ids; none where either is null. */
export function evidenceOf(ix: ReadonlyMap<string, NetEdge[]>, a: string | null, b: string | null): NetEdge[] {
  return a === null || b === null ? [] : (ix.get(pair(a, b)) ?? [])
}

/** An edge's evidence rows; the same edge gives the same promise. */
export type EvidenceLookup = (e: Edge) => Promise<NetEdge[]>

/** The evidence of the edges of a run's graph. network/edges.parquet is read at the first edge asked, and not at all
 *  when the snapshot lists none (then no edge has a row). A failed read is tried again at the next edge. */
export function evidenceLookup(atlas: Atlas, g: Graph, k: Knobs): EvidenceLookup {
  const ids = entityIds(g, k)
  let ix: Promise<Map<string, NetEdge[]>> | null = null
  const asked = new WeakMap<Edge, Promise<NetEdge[]>>()
  return (e) => {
    let p = asked.get(e)
    if (!p) {
      if (!ix) {
        const reading = (atlas.snap.has(P.edges) ? atlas.edges() : Promise.resolve([])).then(indexEvidence)
        ix = reading
        reading.catch(() => ix === reading && (ix = null))
      }
      const mine = (p = ix.then((index) => evidenceOf(index, ids.get(e.from) ?? null, ids.get(e.to) ?? null)))
      asked.set(e, mine)
      mine.catch(() => asked.get(e) === mine && asked.delete(e))
    }
    return p
  }
}
