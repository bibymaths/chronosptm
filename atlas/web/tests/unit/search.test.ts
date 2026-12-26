// Home's search (src/lib/search.ts: buildSearch, find, searchIndex) and "Cite this snapshot" (src/lib/cite.ts), on
// invented entries and on the demo snapshot (invented data).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Atlas } from '../../src/lib/data/atlas'
import { Snapshot } from '../../src/lib/data/snapshot'
import type { SearchEntry } from '../../src/lib/data/types'
import { buildSearch, find, searchIndex, type ModelIndex } from '../../src/lib/search'
import { bibtex, citation, parseCff } from '../../src/lib/cite'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const ENTRIES: SearchEntry[] = [
  ['doi', 'study/INV-S1', '10.0000/inv-1', '10.0000/inv-1'],
  ['kinase', 'kinase/X9KIN', 'XK (X9KIN, kinase)', 'X9KIN XK'],
  ['protein', 'protein/X00001', 'GENEX1 (X00001)', 'X00001 GENEX1'],
  ['protein', 'protein/X00009', 'GENEX9 (X00009)', 'X00009 GENEX9'],
  ['run', 'run/inv-run-a', 'run inv-run-a (INV-S1)', 'inv-run-a INV-S1'],
  ['site', 'site/X00001-S-5-phospho', 'GENEX1 S5 phospho', 'X00001-S-5-phospho GENEX1 X00001'],
  ['study', 'source/INV-GALLERY', 'ptmcurve gallery INV-GALLERY', 'INV-GALLERY'],
  ['study', 'study/INV-S1', 'INV-S1: an invented study', 'INV-S1 INV-S1: an invented study 10.0000/inv-1'],
  ['tf', 'tf/X00009', 'GENEX9 (X00009, TF)', 'X00009 GENEX9'],
]
const IDX: ModelIndex = {
  studies: ['INV-S1'],
  runs: [
    { run_id: 'inv-run-a', study_key: 'INV-S1', entities: ['X00001', 'X00001-S-5-phospho', 'X00009', 'X9MOD'] },
    { run_id: 'inv-run-b', study_key: 'INV-S1', entities: ['X00001'] },
  ],
  rss: new Map([['inv-run-a', 2], ['inv-run-b', 1]]),
}
const index = buildSearch(ENTRIES, IDX)
const hits = (q: string, group: string) => find(index, q).find((g) => g.group === group)!.hits.map((h) => h.item)

describe('the search index', () => {
  it('is built once: every result has its words, lower case', () => {
    for (const item of index.items) {
      expect(item.words.length, item.id).toBeGreaterThan(0)
      for (const w of item.words) expect(w).toBe(w.toLowerCase())
    }
  })

  it('a study is found by its key, its name or its DOI, once', () => {
    for (const q of ['INV-S1', 'invented study', '10.0000/inv-1']) {
      const s = hits(q, 'study')
      expect(s.map((x) => x.id), q).toEqual(['INV-S1'])
      expect(s[0]).toMatchObject({ label: 'INV-S1', what: 'INV-S1: an invented study', href: '#/study/INV-S1' })
    }
    // a ptmcurve gallery page has no page of its own any more: not a result
    expect(find(index, 'INV-GALLERY').every((g) => g.total === 0)).toBe(true)
  })

  it('a model comes from runs.json, with its study, and is found by its entities too', () => {
    expect(hits('inv-run-a', 'model').map((x) => x.id)).toEqual(['inv-run-a'])
    expect(hits('inv-run-a', 'model')[0]).toMatchObject({ what: 'model of INV-S1', href: '#/model/inv-run-a' })
    // both models fit GENEX1; what of it each fits
    const g = find(index, 'GENEX1').find((x) => x.group === 'model')!
    expect(g.hits.map((h) => [h.item.id, h.fits.map((f) => f.id)])).toEqual([
      ['inv-run-a', ['X00001', 'X00001-S-5-phospho']],
      ['inv-run-b', ['X00001']],
    ])
  })

  it('an entity opens the Explorer of its best model, at it; one no model fits leads nowhere', () => {
    // the best model of the study by distance to measured
    expect(hits('GENEX1 S5', 'entity')[0]).toMatchObject({ id: 'X00001-S-5-phospho', model: 'inv-run-a', href: '#/model/inv-run-a?entity=X00001-S-5-phospho' })
    expect(hits('X00001', 'entity')[0]).toMatchObject({ id: 'X00001', model: 'inv-run-b', href: '#/model/inv-run-b?entity=X00001', what: 'protein' })
    // a protein and a TF with one id: one result, both kinds
    expect(hits('GENEX9', 'entity')).toEqual([expect.objectContaining({ id: 'X00009', what: 'protein · TF', label: 'GENEX9 (X00009)' })])
    // a model's gene or kinase search.json does not list
    expect(hits('X9MOD', 'entity')[0]).toMatchObject({ label: 'X9MOD', what: 'gene or kinase of a model', href: '#/model/inv-run-a?entity=X9MOD' })
    // a network kinase no model fits
    expect(hits('X9KIN', 'entity')[0]).toMatchObject({ what: 'kinase', model: null, href: null })
  })

  it('every word of the query must match; an exact id ranks first; each group at most `limit`', () => {
    expect(find(index, 'GENEX1 nothing').every((g) => g.total === 0)).toBe(true)
    expect(find(index, '   ').every((g) => g.total === 0)).toBe(true)
    // "X00001" is the id of the protein and the start of the site's
    expect(hits('X00001', 'entity').map((x) => x.id)).toEqual(['X00001', 'X00001-S-5-phospho'])
    const one = find(index, 'GENEX', 1).find((g) => g.group === 'entity')!
    expect([one.hits.length, one.total]).toEqual([1, 3])
  })
})

describe.skipIf(!haveSnapshot)('the demo snapshot', () => {
  const open = () => Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }).then((s) => new Atlas(s))

  it('the index is built once per snapshot, from search.json and runs.json', async () => {
    const atlas = await open()
    const [a, b] = [searchIndex(atlas), searchIndex(atlas)]
    expect(a).toBe(b)
    const idx = await a
    const kinase = find(idx, 'K10001').find((g) => g.group === 'entity')!.hits[0].item
    expect(kinase).toMatchObject({ what: 'gene or kinase of a model', href: '#/model/run-open-1?entity=K10001' })
    expect(find(idx, 'Z9ZZK6').find((g) => g.group === 'entity')!.hits[0].item.href).toBeNull()
  })

  it('its CITATION.cff gives the citation, as GitHub would write it', () => {
    const c = parseCff(readFileSync(`${SNAPSHOT}/CITATION.cff`, 'utf8'))
    expect(c.authors).toEqual([{ 'family-names': 'Mishra', 'given-names': 'Abhinav' }])
    expect(c.identifiers.map((i) => i.value)).toEqual(['10.0000/invented-atlas', '10.0000/invented-atlas-2'])
    expect(citation(c)).toBe('Mishra, A. (2026). ChronosPTM atlas, snapshot atlas-2026-01-01 (invented data) (Version atlas-2026-01-01) [Data set]. https://github.com/bibymaths/chronosptm')
    expect(bibtex(c)).toBe('@misc{atlas-2026-01-01,\n  author = {Mishra, Abhinav},\n  title = {{ChronosPTM atlas, snapshot atlas-2026-01-01 (invented data)}},\n  year = {2026},\n  version = {atlas-2026-01-01},\n  url = {https://github.com/bibymaths/chronosptm}\n}\n')
  })
})

describe('a citation states only what CITATION.cff states', () => {
  it('several authors, an organisation, no date, no repository', () => {
    const c = parseCff(['title: "An invented atlas"', 'authors:', '  - family-names: "Madeup"', '    given-names: "Bea Clara"', '  - name: "Invented Consortium"', '  - family-names: "Doe"'].join('\n'))
    expect(citation(c)).toBe('Madeup, B. C., Invented Consortium, & Doe (n.d.). An invented atlas.')
    expect(bibtex(c)).toBe('@misc{snapshot,\n  author = {Madeup, Bea Clara and Invented Consortium and Doe},\n  title = {{An invented atlas}}\n}\n')
  })
  it('a value that is a bare word or quoted with single quotes', () => {
    expect(parseCff("title: 'It''s invented'\nversion: atlas-2026-01-01\n")).toMatchObject({ title: "It's invented", version: 'atlas-2026-01-01' })
  })
})
