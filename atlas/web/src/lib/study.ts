// What the Study page (#/study/<key>) reads from the snapshot, as plain data: the entities the study measured (its
// rows of export/measurements.parquet, measured values only: never a derived or a model curve), each model's distance
// to measured in words (runs/distances.json, computed by the atlas; null is "no distance", never 0), the files of the
// study as atlas.json lists them, the ChronosForge releases the gather configuration linked to it (atlas/FORMAT.md
// "forge/releases.json") and the model an entity of it opens (its best model that fits it, lib/search.ts's rule over
// this study's models only). Nothing here computes a value.
import { runDistance } from './data/words'
import type { DerivedSource, Entity, FileEntry, ForgeRelease, Measurement, RunDistances } from './data/types'
import { bestModels, type ModelIndex } from './search'

/** An entity's kind in words (the export's entity_kind) */
const KIND_WORDS: Record<string, string> = { ptm_site: 'site', transcript: 'mRNA', protein: 'protein' }
export const kindWords = (kind: string) => KIND_WORDS[kind] ?? kind.replaceAll('_', ' ')

export interface MeasuredEntity {
  entity_id: string
  entity_kind: string
  /** its name in words (entityLabel) */
  label: string
  /** its measured values in the study (every replicate, condition and time) */
  values: number
  /** of them null: missing, never a value of 0 */
  missing: number
}

/** An entity's name, from entities.parquet: a site by its gene (or protein), residue, position and modification; an
 *  mRNA or a protein by its gene (or its id); anything without those by its id, as stored. */
export function entityLabel(id: string, kind: string, e: Entity | undefined): string {
  const name = e?.gene ?? e?.protein ?? null
  if (kind === 'ptm_site') return name && e?.residue && e.position !== null && e.position !== undefined ? `${name} ${e.residue}${e.position}${e.ptm ? ` ${e.ptm}` : ''}` : id
  if (kind === 'transcript' || kind === 'protein') return `${e?.gene ?? id} ${kindWords(kind)}`
  return e?.gene ?? id
}

/** The entities of a study's measured values: one per entity id and kind, named, with its values and how many of them
 *  are missing; by name (numbers in names in order), then id and kind. */
export function measuredEntities(meas: Measurement[], ents: Entity[]): MeasuredEntity[] {
  const key = (id: string, kind: string) => `${id}\u0000${kind}`
  const named = new Map<string, Entity>()
  for (const e of ents) if (!named.has(key(e.entity_id, e.entity_kind))) named.set(key(e.entity_id, e.entity_kind), e)
  const by = new Map<string, MeasuredEntity>()
  for (const m of meas) {
    const k = key(m.entity_id, m.entity_kind)
    let row = by.get(k)
    if (!row) {
      row = { entity_id: m.entity_id, entity_kind: m.entity_kind, label: entityLabel(m.entity_id, m.entity_kind, named.get(k)), values: 0, missing: 0 }
      by.set(k, row)
    }
    row.values += 1
    if (m.value === null || m.value === undefined) row.missing += 1
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })
  return [...by.values()].sort((a, b) => cmp(a.label, b.label) || cmp(a.entity_id, b.entity_id) || cmp(a.entity_kind, b.entity_kind))
}

/** A model's distance to measured in words: Σ (measured − model)² as runs/distances.json gives it, with the points
 *  compared; or "no distance" and why, in the words the Explorer's model switcher uses: never 0. */
export function distanceWords(d: RunDistances | null | undefined | Error, runId: string): string {
  const x = runDistance(d, runId)
  return 'why' in x ? `no distance (${x.why})` : `${x.value} (${x.n} point${x.n === 1 ? '' : 's'})`
}

/** The replicates the measured values name, in words; "none" where the study has no measured value. */
export const replicateWords = (replicates: string[]) => (replicates.length ? replicates.join(', ') : 'none')

/** The measured values' time units, in words, where they are not just what the study's record states (null: it states
 *  none); null where there is nothing more to say. */
export const unitsApart = (stated: string | null, measured: string[]): string | null => (measured.some((u) => u !== (stated ?? 'not stated')) ? measured.join(', ') : null)

export interface StudyFiles {
  /** the tables the study's values are in (they hold every public study's), its ptmcurve sources' figures and its
   *  ChronosForge record, in atlas.json's order */
  shared: FileEntry[]
  /** each model's own files (runs/<run_id>/), as its Model card lists them */
  models: { run_id: string; files: FileEntry[] }[]
}

/** The files of a study, as atlas.json lists them: the export's tables; with a ptmcurve source, the derived tables and
 *  its figure (and any file of it atlas.json lists); with a linked ChronosForge release, its record; with models,
 *  runs.json, the stored trajectories and the distances, and each model's own files apart. */
export function studyFiles(files: FileEntry[], o: { runs: string[]; sources: DerivedSource[]; forge: boolean }): StudyFiles {
  const want = new Set<string>()
  if (o.sources.length) for (const p of ['derived/sources.json', 'derived/curves.parquet', 'derived/observations.parquet']) want.add(p)
  for (const s of o.sources) {
    if (s.figure) want.add(s.figure)
    for (const f of s.files ?? []) want.add(f.path)
  }
  if (o.forge) want.add('forge/releases.json')
  if (o.runs.length) for (const p of ['runs/runs.json', 'runs/trajectories.parquet', 'runs/distances.json']) want.add(p)
  return {
    shared: files.filter((f) => f.path.startsWith('export/') || want.has(f.path)),
    models: o.runs.map((run_id) => ({ run_id, files: files.filter((f) => f.path.startsWith(`runs/${run_id}/`)) })),
  }
}

/** The ChronosForge releases of a study: those the gather configuration linked to its key (ChronosForge's own study
 *  record has no licence, so only a linked release is in the snapshot, under the study's licence). */
export const linkedReleases = (releases: ForgeRelease[], key: string): ForgeRelease[] => releases.filter((r) => r.study_key === key)

/** The model each entity of a study opens: of this study's models only, the best that fits it by distance to measured
 *  (lib/search.ts bestModels: a tie to the first; a model with no distance never wins over one with a distance). */
export function entityModels(idx: ModelIndex, key: string): Map<string, string> {
  return bestModels({ studies: [key], runs: idx.runs.filter((r) => r.study_key === key), rss: idx.rss, unlisted: idx.unlisted })
}

/** A file's size in words */
export const fmtSize = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(1)} kB` : `${(n / 1e6).toFixed(1)} MB`)
