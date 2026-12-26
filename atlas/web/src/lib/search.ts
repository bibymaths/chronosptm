// The search over search.json: every entry is [kind, page, label, terms]. A query matches an entry when every word of
// it is a prefix of a word of its terms or label (case ignored); exact id matches rank first. And the model an entity
// opens in the Explorer (bestModelFor).
import type { Atlas } from './data/atlas'
import type { SearchEntry } from './data/types'

/** What picks an entity's model: the export's studies, the runs and their distances to the measured values. */
export interface ModelIndex {
  /** the study keys of export/studies.parquet, in its order (the study order) */
  studies: string[]
  /** runs/runs.json's runs, in its order: each with the entities its fit holds (`entities`, the join to the export)
   *  and its model's genes and kinases (`model_entities`), the ids of the Explorer's own entities (its TFs among the
   *  genes) */
  runs: { run_id: string; study_key: string; entities: string[] }[]
  /** each run's distance to measured (runs/distances.json: the total rss); null or not listed: none */
  rss: Map<string, number | null>
}

const DISTANCES = 'runs/distances.json'

/** The index over a snapshot, each file read and checked by the snapshot: runs.json alone says which entities a run's
 *  model has (atlas/FORMAT.md); no knobs.json is read. A snapshot without runs/distances.json, or one whose copy is
 *  refused, gives no run a distance (that is not an error: atlas/FORMAT.md). */
export async function modelIndex(atlas: Atlas): Promise<ModelIndex> {
  const distances = atlas.snap.has(DISTANCES)
    ? atlas.snap.json<{ runs?: { run_id: string; total?: { rss?: number | null } }[] }>(DISTANCES).catch(() => null)
    : Promise.resolve(null)
  const [studies, runs, d] = await Promise.all([atlas.studies(), atlas.runs(), distances])
  const rss = new Map<string, number | null>(runs.runs.map((r) => [r.run_id, null]))
  for (const r of d?.runs ?? []) {
    const v = r.total?.rss
    if (rss.has(r.run_id)) rss.set(r.run_id, typeof v === 'number' && Number.isFinite(v) ? v : null)
  }
  return {
    studies: studies.map((s) => s.study_key),
    runs: runs.runs.map((r) => ({ run_id: r.run_id, study_key: r.study_key, entities: [...new Set([...(r.entities ?? []), ...(r.model_entities ?? [])])] })),
    rss,
  }
}

/**
 * The model an entity opens: of the studies in study order, the first with a run whose fit holds the entity; of that
 * study's runs that hold it, the best by distance to measured (the smallest total rss), a tie to the first in the run
 * order. A run with no distance (null: nothing was compared, or no distances file) never wins over one with a distance:
 * null is missing, never zero. null: no run of a study of the export holds the entity.
 */
export function bestModelFor(entity: string, idx: ModelIndex): string | null {
  for (const study of idx.studies) {
    let best: string | null = null
    let bestRss: number | null = null
    for (const r of idx.runs) {
      if (r.study_key !== study || !r.entities.includes(entity)) continue
      const v = idx.rss.get(r.run_id) ?? null
      const d = v !== null && Number.isFinite(v) ? v : null
      if (best === null || (d !== null && (bestRss === null || d < bestRss))) {
        best = r.run_id
        bestRss = d
      }
    }
    if (best !== null) return best
  }
  return null
}

export interface Hit {
  kind: string
  page: string
  label: string
  score: number
}

const norm = (s: string) => s.toLowerCase()
const words = (s: string) => norm(s).split(/[\s|,;()]+/).filter(Boolean)

export function search(entries: SearchEntry[], query: string, limit = 50): Hit[] {
  const q = words(query)
  if (!q.length) return []
  const whole = norm(query.trim())
  const out: Hit[] = []
  for (const [kind, page, label, terms] of entries) {
    const w = [...words(terms), ...words(label), ...words(page.slice(page.indexOf('/') + 1))]
    let score = 0
    let ok = true
    for (const t of q) {
      let best = 0
      for (const x of w) {
        if (x === t) best = Math.max(best, 3)
        else if (x.startsWith(t)) best = Math.max(best, 2)
        else if (t.length >= 3 && x.includes(t)) best = Math.max(best, 1)
      }
      if (!best) {
        ok = false
        break
      }
      score += best
    }
    if (!ok) continue
    if (norm(page.slice(page.indexOf('/') + 1)) === whole) score += 10
    out.push({ kind, page, label, score })
  }
  out.sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label))
  return out.slice(0, limit)
}
