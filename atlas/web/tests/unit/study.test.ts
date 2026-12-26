// The Study page's reading of a snapshot (src/lib/study.ts): its measured entities (measured values only, a null
// counted as missing, never as a value of 0), each model's distance to measured in words (null is "no distance", never
// 0), the files of the study, the ChronosForge releases linked to it and the model an entity of it opens.
import { describe, expect, it } from 'vitest'
import type { Entity, FileEntry, ForgeRelease, Measurement, RunDistances } from '../../src/lib/data/types'
import type { ModelIndex } from '../../src/lib/search'
import { distanceWords, entityLabel, entityModels, linkedReleases, measuredEntities, replicateWords, studyFiles, unitsApart } from '../../src/lib/study'

const ent = (entity_id: string, entity_kind: string, more: Partial<Entity> = {}): Entity => ({
  entity_id, entity_kind, canonical: true, protein: null, gene: null, residue: null, position: null, ptm: null, uniprot_id: null, modification_type: null, id_status: 'ok', id_reason: null, ptmweave_version: null, ...more,
})
const m = (entity_id: string, entity_kind: string, value: number | null, time = 0, replicate = 'r1'): Measurement =>
  ({ entity_id, entity_kind, study_key: 'INV-S1', condition: null, replicate, time, time_unit: 'minutes', value, value_type: 'log2_fc' }) as unknown as Measurement

describe('the entities a study measured', () => {
  const ENTS = [
    ent('X00001', 'protein', { gene: 'GENEX1', protein: 'X00001' }),
    ent('X00001', 'transcript', { gene: 'GENEX1', protein: 'X00001' }),
    ent('X00001-S-5-phospho', 'ptm_site', { gene: 'GENEX1', protein: 'X00001', residue: 'S', position: 5, ptm: 'phospho' }),
    ent('X00002-T-12-phospho', 'ptm_site', { gene: null, protein: 'X00002', residue: 'T', position: 12, ptm: 'phospho' }),
  ]
  it('one per entity id and kind, with its values and how many of them are missing (null, never 0)', () => {
    const rows = measuredEntities(
      [m('X00001', 'protein', 0), m('X00001', 'protein', null, 5), m('X00001', 'transcript', 1.5), m('X00001-S-5-phospho', 'ptm_site', null), m('X00001-S-5-phospho', 'ptm_site', null, 5), m('X00001-S-5-phospho', 'ptm_site', 0.2, 5, 'r2')],
      ENTS,
    )
    expect(rows.map((r) => [r.entity_id, r.entity_kind, r.values, r.missing])).toEqual([
      ['X00001', 'transcript', 1, 0],
      ['X00001', 'protein', 2, 1],
      ['X00001-S-5-phospho', 'ptm_site', 3, 2],
    ])
    // a value of 0 is a value, not a missing one
    expect(rows.find((r) => r.entity_kind === 'protein')!.missing).toBe(1)
  })
  it('named by entities.parquet: a site by its gene, residue and position; mRNA and protein by their gene', () => {
    expect(entityLabel('X00001-S-5-phospho', 'ptm_site', ENTS[2])).toBe('GENEX1 S5 phospho')
    expect(entityLabel('X00001', 'transcript', ENTS[1])).toBe('GENEX1 mRNA')
    expect(entityLabel('X00001', 'protein', ENTS[0])).toBe('GENEX1 protein')
    // no gene: the protein's accession; nothing to name it by: its id, as stored
    expect(entityLabel('X00002-T-12-phospho', 'ptm_site', ENTS[3])).toBe('X00002 T12 phospho')
    expect(entityLabel('X00009', 'protein', undefined)).toBe('X00009 protein')
    expect(entityLabel('X9-odd', 'ptm_site', undefined)).toBe('X9-odd')
  })
})

describe('a model’s distance to measured, in words', () => {
  const D: RunDistances = {
    format: 'chronosptm-atlas-distances/1',
    runs: [
      { run_id: 'inv-run-a', study_key: 'INV-S1', total: { rss: 97.99483576052181, n: 76 } },
      { run_id: 'inv-run-b', study_key: 'INV-S1', total: { rss: null, n: 0 } },
      { run_id: 'inv-run-c', study_key: 'INV-S1', total: { rss: 0.000123456, n: 1 } },
      { run_id: 'inv-run-d', study_key: 'INV-S1', total: { rss: 0, n: 4 } },
    ],
  }
  it('three significant digits, with the points compared', () => {
    expect(distanceWords(D, 'inv-run-a')).toBe('98 (76 points)')
    expect(distanceWords(D, 'inv-run-c')).toBe('1.23e-4 (1 point)')
    // a distance of 0 that was computed is 0
    expect(distanceWords(D, 'inv-run-d')).toBe('0 (4 points)')
  })
  it('null, not listed, no distances file, or one refused: no distance and why, never 0', () => {
    expect(distanceWords(D, 'inv-run-b')).toBe('no distance (nothing was compared)')
    expect(distanceWords(D, 'inv-run-x')).toBe('no distance (runs/distances.json does not list it)')
    expect(distanceWords(null, 'inv-run-a')).toBe('no distance (the snapshot has no runs/distances.json)')
    expect(distanceWords(new Error('refused'), 'inv-run-a')).toBe('no distance (runs/distances.json could not be read)')
  })
})

describe('the files of a study', () => {
  const f = (path: string, kind = 'metadata'): FileEntry => ({ path, kind, bytes: 1, sha256: '0'.repeat(64) })
  const FILES = [
    f('CITATION.cff'), f('derived/curves.parquet'), f('derived/figures/INV-S1-ptmcurve.html'), f('derived/figures/OTHER.html'), f('derived/observations.parquet'), f('derived/sources.json'),
    f('export/measurements.parquet', 'measured'), f('export/studies.parquet'), f('forge/releases.json'), f('network/edges.parquet'),
    f('runs/distances.json'), f('runs/distances-input.json'), f('runs/inv-run-a/model.xml'), f('runs/inv-run-a/engine/knobs.json'), f('runs/inv-run-b/model.xml'), f('runs/inv-run-z/model.xml'), f('runs/runs.json'), f('runs/trajectories.parquet'),
  ]
  it('its export tables, its ptmcurve sources’ tables and figures, its ChronosForge record and its models’ tables; each model’s own files apart', () => {
    const s = studyFiles(FILES, { runs: ['inv-run-a', 'inv-run-b'], sources: [{ key: 'INV-S1-ptmcurve', study_key: 'INV-S1', origin: 'bundle', figure: 'derived/figures/INV-S1-ptmcurve.html' }], forge: true })
    expect(s.shared.map((x) => x.path)).toEqual([
      'derived/curves.parquet', 'derived/figures/INV-S1-ptmcurve.html', 'derived/observations.parquet', 'derived/sources.json',
      'export/measurements.parquet', 'export/studies.parquet', 'forge/releases.json', 'runs/distances.json', 'runs/runs.json', 'runs/trajectories.parquet',
    ])
    expect(s.models).toEqual([
      { run_id: 'inv-run-a', files: [f('runs/inv-run-a/model.xml'), f('runs/inv-run-a/engine/knobs.json')] },
      { run_id: 'inv-run-b', files: [f('runs/inv-run-b/model.xml')] },
    ])
  })
  it('a study with no model, no ptmcurve source and no linked release: its export tables only', () => {
    const s = studyFiles(FILES, { runs: [], sources: [], forge: false })
    expect(s.shared.map((x) => x.path)).toEqual(['export/measurements.parquet', 'export/studies.parquet'])
    expect(s.models).toEqual([])
  })
})

describe('the ChronosForge releases of a study', () => {
  const R = [{ key: 'forge-a', study_key: 'INV-S1' }, { key: 'forge-b', study_key: 'INV-S2' }, { key: 'forge-c', study_key: 'INV-S1' }] as ForgeRelease[]
  it('only those the gather configuration linked to it (their study_key); none is none', () => {
    expect(linkedReleases(R, 'INV-S1').map((r) => r.key)).toEqual(['forge-a', 'forge-c'])
    expect(linkedReleases(R, 'INV-S3')).toEqual([])
  })
})

describe('the model an entity of a study opens', () => {
  const IDX: ModelIndex = {
    studies: ['INV-S0', 'INV-S1'],
    runs: [
      { run_id: 'inv-run-0', study_key: 'INV-S0', entities: ['X00001'] },
      { run_id: 'inv-run-a', study_key: 'INV-S1', entities: ['X00001', 'X00001-S-5-phospho'] },
      { run_id: 'inv-run-b', study_key: 'INV-S1', entities: ['X00001'] },
      { run_id: 'inv-run-c', study_key: 'INV-S1', entities: ['X00003'] },
    ],
    rss: new Map<string, number | null>([['inv-run-0', 0.1], ['inv-run-a', 2], ['inv-run-b', 1], ['inv-run-c', null]]),
    unlisted: [],
  }
  it('this study’s best model that fits it, by distance to measured; never another study’s', () => {
    const best = entityModels(IDX, 'INV-S1')
    expect(best.get('X00001')).toBe('inv-run-b')
    expect(best.get('X00001-S-5-phospho')).toBe('inv-run-a')
    // a model with no distance still opens what only it fits (null is missing, not a reason to hide the model)
    expect(best.get('X00003')).toBe('inv-run-c')
    expect(best.has('X00009')).toBe(false)
    expect(entityModels(IDX, 'INV-S0').get('X00001')).toBe('inv-run-0')
  })
})

describe('the design in words', () => {
  it('replicates: a study with no measured value has none', () => {
    expect(replicateWords(['r1', 'r2'])).toBe('r1, r2')
    expect(replicateWords([])).toBe('none')
  })
  it('the measured values’ time units are said only where they differ from what the study states', () => {
    expect(unitsApart('minutes', ['minutes'])).toBeNull()
    expect(unitsApart('minutes', ['minutes', 'not stated'])).toBe('minutes, not stated')
    // neither states one: "(time unit not stated)" says it once
    expect(unitsApart(null, ['not stated'])).toBeNull()
    expect(unitsApart(null, ['hours'])).toBe('hours')
  })
})
