// The search of Home and the palette, over the snapshot's studies, models and entities, and the model an entity opens
// in the Explorer (bestModelFor). The index is built once per snapshot (searchIndex): search.json's studies (with their
// DOIs) and entities (sites, proteins, TFs, kinases), runs.json's models, and the genes and kinases of the models that
// search.json does not list; each with its words, lower case. A query matches a result when every word of it is a
// word of the result, the start of one, or (from 3 letters) inside one; an exact id ranks first, across the groups too
// (ranked: what Enter and the palette open first). An entity opens the Explorer of the model that fits it
// (bestModelFor), at that entity; one no model fits leads nowhere and says so, and in a snapshot whose runs.json does not
// list its models' entities (older than model_entities) it says that instead: whether a model fits it is not known.
import type { Atlas } from './data/atlas'
import type { SearchEntry } from './data/types'
import { href } from './route.svelte'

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
  /** the runs with an engine whose model's entities runs.json does not list (a snapshot older than model_entities):
   *  for these, only the export entities their fit joins to are known */
  unlisted: string[]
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
    unlisted: runs.runs.filter((r) => r.engine && !Array.isArray(r.model_entities)).map((r) => r.run_id),
  }
}

/**
 * The model an entity opens: of the studies in study order, the first with a run whose fit holds the entity; of that
 * study's runs that hold it, the best by distance to measured (the smallest total rss), a tie to the first in the run
 * order. A run with no distance (null: nothing was compared, or no distances file) never wins over one with a distance:
 * null is missing, never zero. null: no run of a study of the export holds the entity.
 */
export function bestModelFor(entity: string, idx: ModelIndex): string | null {
  return bestModels(idx).get(entity) ?? null
}

const best = new WeakMap<ModelIndex, Map<string, string>>()

/** Every entity's model (bestModelFor), found in one pass over the runs and kept per index: the studies in study order,
 *  each one's runs in run order; an entity a study's run holds takes the best of that study's runs, unless an earlier
 *  study's run holds it already. */
export function bestModels(idx: ModelIndex): Map<string, string> {
  let out = best.get(idx)
  if (out) return out
  out = new Map()
  const of = new Map<string, ModelIndex['runs']>()
  for (const r of idx.runs) {
    const list = of.get(r.study_key)
    if (list) list.push(r)
    else of.set(r.study_key, [r])
  }
  for (const study of new Set(idx.studies)) {
    const here = new Map<string, { run: string; rss: number | null }>()
    for (const r of of.get(study) ?? []) {
      const v = idx.rss.get(r.run_id) ?? null
      const d = v !== null && Number.isFinite(v) ? v : null
      for (const e of r.entities) {
        if (out.has(e)) continue
        const b = here.get(e)
        if (!b || (d !== null && (b.rss === null || d < b.rss))) here.set(e, { run: r.run_id, rss: d })
      }
    }
    for (const [e, b] of here) out.set(e, b.run)
  }
  best.set(idx, out)
  return out
}

/** What a result is: an entity (it opens the Explorer of a model that fits it), a model, or a study. */
export type Group = 'entity' | 'model' | 'study'
/** The groups, in the order they are shown. */
export const GROUPS: readonly Group[] = ['entity', 'model', 'study']

export interface SearchItem {
  group: Group
  /** the entity id, the run id or the study key */
  id: string
  /** what the result says first */
  label: string
  /** what it is, in words: an entity's kinds ("site", "protein · TF") that its label does not say already, a model's
   *  study, a study's name */
  what: string
  /** an entity's model (bestModelFor); null: no model of the snapshot fits it */
  model: string | null
  /** where it leads: the Explorer (an entity, at it; a model) or the study; null: nowhere */
  href: string | null
  /** why it leads nowhere, in words (an entity no model fits, or one whose model is not known); null: it leads somewhere */
  nowhere: string | null
  /** a model's entities, as found by the search (what "fits …" names) */
  holds: SearchItem[]
  /** its words, lower case: built once */
  words: string[]
}

export interface SearchIndex {
  items: SearchItem[]
}

export interface Hit {
  item: SearchItem
  score: number
  /** a model's entities the query found it by */
  fits: SearchItem[]
}

/** The hits of one group, the best first, at most `limit`, and how many there are in all. */
export interface GroupHits {
  group: Group
  hits: Hit[]
  total: number
}

const norm = (s: string) => s.toLowerCase()
const words = (s: string) => norm(s).split(/[\s|,;()]+/).filter(Boolean)
/** search.json's kinds of entity, each a page of the site before its three, in words */
const ENTITY_KINDS: Record<string, string> = { site: 'site', protein: 'protein', tf: 'TF', kinase: 'kinase' }
/** a model's entity (runs.json model_entities) that search.json does not list */
const OF_A_MODEL = 'gene or kinase of a model'

/** The index over search.json's entries and the models of `idx` (runs.json, in its order). Every word is split and
 *  lowered here, once. search.json's runs are runs.json's; an entry of any other kind (a ptmcurve gallery page, whose
 *  page went) is not a result. */
export function buildSearch(entries: SearchEntry[], idx: ModelIndex): SearchIndex {
  const entities = new Map<string, { kinds: string[]; label: string; words: Set<string> }>()
  const studies = new Map<string, { name: string | null; words: Set<string> }>()
  for (const [kind, page, label, terms] of entries) {
    const at = page.indexOf('/')
    const to = page.slice(0, at)
    const id = page.slice(at + 1)
    if (at < 1 || !id) continue
    const w = [...words(terms), ...words(label), ...words(id)]
    if (to === kind && kind in ENTITY_KINDS) {
      const e = entities.get(id) ?? { kinds: [], label, words: new Set<string>() }
      if (!e.kinds.includes(ENTITY_KINDS[kind])) e.kinds.push(ENTITY_KINDS[kind])
      for (const x of w) e.words.add(x)
      entities.set(id, e)
    } else if (to === 'study' && (kind === 'study' || kind === 'doi')) {
      const s = studies.get(id) ?? { name: null, words: new Set<string>() }
      if (kind === 'study' && label !== id) s.name = label
      for (const x of w) s.words.add(x)
      studies.set(id, s)
    }
  }
  for (const r of idx.runs) for (const e of r.entities) if (!entities.has(e)) entities.set(e, { kinds: [OF_A_MODEL], label: e, words: new Set(words(e)) })
  const models = bestModels(idx)
  // an entity no model is found for: in a snapshot that lists every model's entities, no model fits it; otherwise that
  // is not known
  const unknown = idx.unlisted.length ? `not known: this snapshot does not list the entities of ${names(idx.unlisted)}` : null
  const entityItems = new Map<string, SearchItem>()
  for (const [id, e] of entities) {
    const model = models.get(id) ?? null
    const said = new Set(words(e.label))
    const what = e.kinds.filter((k) => !said.has(norm(k))).join(' · ')
    entityItems.set(id, { group: 'entity', id, label: e.label, what, model, href: model === null ? null : href('model', model, { entity: id }), nowhere: model !== null ? null : (unknown ?? 'no model of this snapshot fits it'), holds: [], words: [...e.words] })
  }
  const modelItems: SearchItem[] = idx.runs.map((r) => {
    const holds = r.entities.map((e) => entityItems.get(e)!)
    return { group: 'model', id: r.run_id, label: r.run_id, what: `model of ${r.study_key}`, model: r.run_id, href: href('model', r.run_id), nowhere: null, holds, words: [...new Set([...words(r.run_id), ...words(r.study_key), ...holds.flatMap((h) => h.words)])] }
  })
  const studyItems: SearchItem[] = [...studies].map(([id, s]) => ({ group: 'study', id, label: id, what: s.name ?? '', model: null, href: href('study', id), nowhere: null, holds: [], words: [...s.words] }))
  return { items: [...entityItems.values(), ...modelItems, ...studyItems] }
}

/** run ids in words: "a", "a and b", "a, b and 3 more" */
function names(ids: string[]): string {
  if (ids.length <= 2) return ids.join(' and ')
  return `${ids.slice(0, 2).join(', ')} and ${ids.length - 2} more`
}

/** How well `words` match the query words `q` (0: not at all): per query word, 3 for a whole word, 2 for the start of
 *  one, 1 for a part of one (from 3 letters); and 10 more when the query is the result's id. */
function score(item: SearchItem, q: string[], whole: string): number {
  let total = 0
  for (const t of q) {
    let best = 0
    for (const x of item.words) {
      if (x === t) {
        best = 3
        break
      }
      if (x.startsWith(t)) best = Math.max(best, 2)
      else if (best < 1 && t.length >= 3 && x.includes(t)) best = 1
    }
    if (!best) return 0
    total += best
  }
  return norm(item.id) === whole ? total + 10 : total
}

/** The results of a query, by group, each the best first (a tie: by label), at most `limit` a group. The group with
 *  the best result comes first (a tie: entities, models, studies), so an exact id leads whatever its group. */
export function find(index: SearchIndex, query: string, limit = 6): GroupHits[] {
  const q = words(query)
  const whole = norm(query.trim())
  const by = new Map<Group, Hit[]>(GROUPS.map((g) => [g, []]))
  if (q.length)
    for (const item of index.items) {
      const s = score(item, q, whole)
      if (s) by.get(item.group)!.push({ item, score: s, fits: item.group === 'model' ? item.holds.filter((h) => score(h, q, whole) > 0) : [] })
    }
  const out = GROUPS.map((group) => {
    const all = by.get(group)!.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
    return { group, hits: all.slice(0, limit), total: all.length }
  })
  const top = (g: GroupHits) => g.hits[0]?.score ?? 0
  return out.sort((a, b) => top(b) - top(a))
}

/** The hits of `groups` (find) in one list, the best first across the groups (a tie: in the order of the groups): what
 *  Enter opens (the first that leads somewhere) and the palette lists. */
export function ranked(groups: GroupHits[]): Hit[] {
  return groups.flatMap((g) => g.hits).sort((a, b) => b.score - a.score)
}

const built = new WeakMap<Atlas, Promise<SearchIndex>>()

/** The snapshot's search index, built once (Home and the palette share it); a failed read is tried again next time. */
export function searchIndex(atlas: Atlas): Promise<SearchIndex> {
  let p = built.get(atlas)
  if (!p) {
    p = Promise.all([atlas.search(), modelIndex(atlas)]).then(([entries, idx]) => buildSearch(entries, idx))
    built.set(atlas, p)
    p.catch(() => built.delete(atlas))
  }
  return p
}
