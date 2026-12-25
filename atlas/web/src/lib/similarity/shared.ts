// One SimilarityData per snapshot (the rows are read and checked once).
import type { Atlas } from '../data/atlas'
import { SimilarityData } from './data'

const cache = new WeakMap<Atlas, Promise<SimilarityData>>()
export function similarityOf(atlas: Atlas): Promise<SimilarityData> {
  let p = cache.get(atlas)
  if (!p) {
    p = SimilarityData.load(atlas)
    cache.set(atlas, p)
    p.catch(() => cache.delete(atlas))
  }
  return p
}

export const RULES = [
  'Only curves of one pool are compared: the same kind, the same value type, and the same “scaled” flag (noise known or not).',
  'Times are in minutes; a curve is compared only on the range both curves share, at least half of the query’s own range, and interpolated only inside it.',
  'Distances are in noise units where both noises are known (“scaled”), otherwise “unscaled”, in the value’s own units.',
  'Flat curves and curves with one time are left out and counted.',
  'Measured, derived and model curves are in different pools: they are searched apart unless “both” is ticked (then every pool of the same value type and scaled flag).',
  'Similar means this readout cannot tell the two apart; it does not mean the biology is the same.',
]

/** The page of a curve's entity, if the snapshot has one. */
export function entityHref(kind: string, entityId: string | null): string | null {
  if (!entityId) return null
  return /-[A-Z]-\d+-/.test(entityId) ? `#/site/${encodeURIComponent(entityId)}` : `#/protein/${encodeURIComponent(entityId)}`
}
