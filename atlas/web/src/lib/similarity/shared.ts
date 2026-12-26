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
