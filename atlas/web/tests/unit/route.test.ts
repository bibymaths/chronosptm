// The site's three routes and the old links that still land (src/lib/route.svelte.ts), and the model an entity of an
// old link opens (bestModelFor in src/lib/search.ts). Invented ids only.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Atlas } from '../../src/lib/data/atlas'
import { Snapshot } from '../../src/lib/data/snapshot'
import { landing, parseHash, MOVED_TO_DATA_SOURCES, MOVED_TO_EXPLORER, NO_MODEL_FITS } from '../../src/lib/route.svelte'
import { bestModelFor, buildSearch, find, modelIndex, type ModelIndex } from '../../src/lib/search'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

describe('the routes', () => {
  it('are Home, a study and a model', () => {
    for (const h of ['', '#', '#/']) expect(parseHash(h), h).toMatchObject({ page: 'home', id: '' })
    expect(parseHash('#/study/INV-S1')).toMatchObject({ page: 'study', id: 'INV-S1', params: {} })
    expect(parseHash('#/model/inv%7Crun?net=open&entity=X00001')).toMatchObject({ page: 'model', id: 'inv|run', params: { net: 'open', entity: 'X00001' } })
  })

  it('every old route maps as specified', () => {
    const DS = MOVED_TO_DATA_SOURCES
    const EX = MOVED_TO_EXPLORER
    expect(DS).toBe("That page moved into Home's Data sources.")
    expect(EX).toBe('That page moved into the Explorer.')
    // [old link, where it lands when the entity's best model is inv-best, the notice Home shows]
    const cases: [string, string, string | null][] = [
      // a run: its model
      ['#/run/inv-run-a', '#/model/inv-run-a', null],
      ['#/run/inv-run-a?panel=fit', '#/model/inv-run-a', null],
      ['#/run/inv%7Crun', '#/model/inv%7Crun', null],
      // a protein, a site, a TF, a kinase: the Explorer of the entity's best model, at that entity
      ['#/protein/X00001', '#/model/inv-best?entity=X00001', null],
      ['#/site/X00001-S-5-phospho', '#/model/inv-best?entity=X00001-S-5-phospho', null],
      ['#/site/X00001-S-5-phospho?hops=2', '#/model/inv-best?entity=X00001-S-5-phospho', null],
      ['#/tf/X00009', '#/model/inv-best?entity=X00009', null],
      ['#/kinase/X00007', '#/model/inv-best?entity=X00007', null],
      ['#/kinase/X00007?hops=2', '#/model/inv-best?entity=X00007', null],
      // About: Home, into its Data sources
      ['#/about', '#/', DS],
      // every other old route: Home, into the Explorer
      ['#/files', '#/', EX],
      ['#/sql', '#/', EX],
      ['#/network/X00007?hops=2', '#/', EX],
      ['#/source/INV-ptmcurve', '#/', EX],
      ['#/similar/measured%7CINV%7CX00001-S-5-phospho%7Cptm_site%7C%7Cr1', '#/', EX],
      // and every link the site never had, or one it cannot read
      ['#/no-such-page', '#/', EX],
      ['#/Study/INV-S1', '#/', EX],
      ['#nope', '#/', EX],
      ['#/run', '#/', EX],
      ['#/protein/', '#/', EX],
      ['#/kinase', '#/', EX],
      ['#/site/%E0%A4%A', '#/', EX],
      ['#/model/%E0%A4%A', '#/', EX],
    ]
    for (const [old, hash, notice] of cases) {
      const r = parseHash(old)
      expect(r.page, old).toBe('moved')
      expect(landing(r.moved!, 'inv-best'), old).toEqual({ hash, notice })
    }
  })

  it('an old link to an entity no model fits lands on Home and says so, naming the entity, in search’s words', () => {
    for (const [old, entity] of [['#/protein/X00001', 'X00001'], ['#/site/X00001-S-5-phospho', 'X00001-S-5-phospho'], ['#/tf/X00009', 'X00009'], ['#/kinase/X00007', 'X00007']]) {
      const notice = `That page moved into the Explorer, which has nothing to open for ${entity}: no model of this snapshot fits it.`
      expect(landing(parseHash(old).moved!, null), old).toEqual({ hash: '#/', notice })
      expect(notice).toContain(NO_MODEL_FITS)
      // where that is not known (a snapshot that does not list every model's entities, or models that could not be
      // read), only where the page went
      expect(landing(parseHash(old).moved!, null, false), old).toEqual({ hash: '#/', notice: MOVED_TO_EXPLORER })
    }
    // the words are search's own, for an entity of a snapshot no model fits
    const idx: ModelIndex = { studies: ['INV-S1'], runs: [{ run_id: 'inv-run-a', study_key: 'INV-S1', entities: ['X00001'] }], rss: new Map(), unlisted: [] }
    const search = buildSearch([['kinase', 'kinase/X9KIN', 'XK (X9KIN, kinase)', 'X9KIN XK']], idx)
    expect(find(search, 'X9KIN').find((g) => g.group === 'entity')!.hits[0].item.nowhere).toBe(NO_MODEL_FITS)
  })
})

describe('the model an entity opens (bestModelFor)', () => {
  const ALL = ['X00001', 'X00001-S-5-phospho']
  const run = (run_id: string, study_key: string, entities = ALL) => ({ run_id, study_key, entities })
  const index = (runs: ModelIndex['runs'], rss: [string, number | null][], studies = ['INV-S1', 'INV-S2']): ModelIndex => ({ studies, runs, rss: new Map(rss), unlisted: [] })

  it('is the study’s best by distance to measured', () => {
    const idx = index([run('inv-a', 'INV-S1'), run('inv-b', 'INV-S1'), run('inv-c', 'INV-S1')], [['inv-a', 3.5], ['inv-b', 0.25], ['inv-c', 1]])
    expect(bestModelFor('X00001', idx)).toBe('inv-b')
    // 0 is a distance (a perfect fit), the smallest there is
    expect(bestModelFor('X00001', index(idx.runs, [['inv-a', 3.5], ['inv-b', 0.25], ['inv-c', 0]]))).toBe('inv-c')
  })

  it('ties go to the first in the study’s run order', () => {
    expect(bestModelFor('X00001', index([run('inv-a', 'INV-S1'), run('inv-b', 'INV-S1'), run('inv-c', 'INV-S1')], [['inv-a', 2], ['inv-b', 1], ['inv-c', 1]]))).toBe('inv-b')
    expect(bestModelFor('X00001', index([run('inv-c', 'INV-S1'), run('inv-b', 'INV-S1')], [['inv-b', 1], ['inv-c', 1]]))).toBe('inv-c')
  })

  it('a run with no distance never wins over one with a distance: null is missing, never zero', () => {
    const runs = [run('inv-a', 'INV-S1'), run('inv-b', 'INV-S1'), run('inv-c', 'INV-S1')]
    expect(bestModelFor('X00001', index(runs, [['inv-a', null], ['inv-b', 7], ['inv-c', null]]))).toBe('inv-b')
    // not listed in distances.json, or not a finite number: no distance either
    expect(bestModelFor('X00001', index(runs, [['inv-a', Number.NaN], ['inv-c', 7]]))).toBe('inv-c')
    // none has a distance (a snapshot without runs/distances.json): the first in run order
    expect(bestModelFor('X00001', index(runs, [['inv-a', null], ['inv-b', null]]))).toBe('inv-a')
    expect(bestModelFor('X00001', index(runs, []))).toBe('inv-a')
  })

  it('the first study in study order that has a model of the entity, whatever the other’s distances', () => {
    const runs = [run('inv-a', 'INV-S1'), run('inv-b', 'INV-S2')]
    const rss: [string, number | null][] = [['inv-a', 9], ['inv-b', 0.1]]
    expect(bestModelFor('X00001', index(runs, rss, ['INV-S1', 'INV-S2']))).toBe('inv-a')
    expect(bestModelFor('X00001', index(runs, rss, ['INV-S2', 'INV-S1']))).toBe('inv-b')
    // a study with no model of the entity is passed over
    expect(bestModelFor('X00001-S-5-phospho', index([run('inv-a', 'INV-S1', ['X00001']), run('inv-b', 'INV-S2')], rss))).toBe('inv-b')
  })

  it('only a run whose fit holds the entity', () => {
    const runs = [run('inv-a', 'INV-S1', ['X00001']), run('inv-b', 'INV-S1', ALL)]
    expect(bestModelFor('X00001-S-5-phospho', index(runs, [['inv-a', 0.1], ['inv-b', 5]]))).toBe('inv-b')
    expect(bestModelFor('X00001', index(runs, [['inv-a', 0.1], ['inv-b', 5]]))).toBe('inv-a')
  })

  it('none for an entity no model fits, or a model of a study the export does not hold', () => {
    const idx = index([run('inv-a', 'INV-S1'), run('inv-b', 'INV-S9', ['X00002'])], [['inv-a', 1], ['inv-b', 1]])
    expect(bestModelFor('X00003', idx)).toBeNull()
    expect(bestModelFor('X00002', idx)).toBeNull()
    expect(bestModelFor('', idx)).toBeNull()
    // a run id that is a property name of an object is a run id
    expect(bestModelFor('X00001', index([run('constructor', 'INV-S1')], []))).toBe('constructor')
  })
})

describe.skipIf(!haveSnapshot)('the demo snapshot: the model an entity opens', () => {
  const open = (tamper = {}, log: string[] = []) => Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT, tamper, log), cache: null }).then((s) => new Atlas(s))

  it('reads the studies, the runs with their models’ entities and runs/distances.json through the snapshot', async () => {
    const log: string[] = []
    const idx = await modelIndex(await open({}, log))
    expect(idx.runs.map((r) => r.run_id)).toEqual(['run-open-1', 'run-open-2'])
    expect(idx.unlisted).toEqual([])
    // runs.json's entities (the join to the export), then its model_entities (the genes and kinases of the model, the
    // ids the Explorer's own entities have): the TF gene T10001 and the kinase K10001 are not measured
    for (const r of idx.runs) expect(r.entities).toEqual(['P10001', 'P10001-S-5-phospho', 'P10001-T-9-phospho', 'P10002', 'P10002-Y-3-phospho', 'K10001', 'T10001'])
    // runs.json alone: no run's engine/knobs.json is read for it
    expect(log.filter((p) => p.endsWith('knobs.json'))).toEqual([])
    expect(idx.studies[0]).toBe('Synthetic2026_atlas_open')
    // the two runs are as far from the measured values as each other: the first in run order
    expect(idx.rss.get('run-open-1')).toBe(idx.rss.get('run-open-2'))
    expect(idx.rss.get('run-open-1')).toBeGreaterThan(0)
    expect(bestModelFor('P10002', idx)).toBe('run-open-1')
    expect(bestModelFor('P10001-T-9-phospho', idx)).toBe('run-open-1')
    expect(bestModelFor('K10001', idx)).toBe('run-open-1')
    // the old links of the model's TF and kinase (search.json links #/tf/T10001) land in the Explorer, at them
    expect(landing(parseHash('#/tf/T10001').moved!, bestModelFor('T10001', idx))).toEqual({ hash: '#/model/run-open-1?entity=T10001', notice: null })
    expect(landing(parseHash('#/kinase/K10001').moved!, bestModelFor('K10001', idx))).toEqual({ hash: '#/model/run-open-1?entity=K10001', notice: null })
    // a TF and a kinase of the network no run fits
    expect(bestModelFor('Z9ZZT1', idx)).toBeNull()
    expect(bestModelFor('Z9ZZK6', idx)).toBeNull()
  })

  it('a refused knobs.json changes nothing: runs.json lists the model’s entities', async () => {
    const idx = await modelIndex(await open({ 'runs/run-open-1/engine/knobs.json': (b: Uint8Array) => b.map((x, i) => (i === 10 ? x ^ 1 : x)) }))
    expect(idx.runs[0].entities).toContain('K10001')
    expect(bestModelFor('K10001', idx)).toBe('run-open-1')
    expect(bestModelFor('T10001', idx)).toBe('run-open-1')
  })

  it('a run without model_entities adds only its entities', async () => {
    const without = (b: Uint8Array) => {
      const r = JSON.parse(new TextDecoder().decode(b))
      delete r.runs[0].model_entities
      return new TextEncoder().encode(JSON.stringify(r))
    }
    const fix = (b: Uint8Array) => {
      // runs.json changed: atlas.json lists its new sha256, as a snapshot sealed that way would
      const a = JSON.parse(new TextDecoder().decode(b))
      const changed = without(new Uint8Array(readFileSync(`${SNAPSHOT}/runs/runs.json`)))
      Object.assign(a.files.find((f: { path: string }) => f.path === 'runs/runs.json'), { sha256: createHash('sha256').update(changed).digest('hex'), bytes: changed.byteLength })
      return new TextEncoder().encode(JSON.stringify(a))
    }
    const idx = await modelIndex(await open({ 'atlas.json': fix, 'runs/runs.json': without }))
    expect(idx.runs[0].entities).toEqual(['P10001', 'P10001-S-5-phospho', 'P10001-T-9-phospho', 'P10002', 'P10002-Y-3-phospho'])
    expect(bestModelFor('K10001', idx)).toBe('run-open-2')
    // a run with an engine whose model's entities runs.json does not list
    expect(idx.unlisted).toEqual(['run-open-1'])
  })

  it('a snapshot without runs/distances.json, or one that refuses it, has no distances', async () => {
    const without = (b: Uint8Array) => {
      const a = JSON.parse(new TextDecoder().decode(b))
      a.files = a.files.filter((f: { path: string }) => f.path !== 'runs/distances.json')
      return new TextEncoder().encode(JSON.stringify(a))
    }
    for (const tamper of [{ 'atlas.json': without }, { 'runs/distances.json': (b: Uint8Array) => b.map((x, i) => (i === 10 ? x ^ 1 : x)) }]) {
      const idx = await modelIndex(await open(tamper))
      expect([...idx.rss.values()].every((v) => v === null)).toBe(true)
      expect(bestModelFor('P10002', idx)).toBe('run-open-1')
    }
  })
})
