// Home's search (src/lib/search.ts: buildSearch, find, searchIndex) and "Cite this snapshot" (src/lib/cite.ts), on
// invented entries and on the demo snapshot (invented data).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Atlas } from '../../src/lib/data/atlas'
import { Snapshot } from '../../src/lib/data/snapshot'
import type { SearchEntry } from '../../src/lib/data/types'
import { bestModelFor, bestModels, buildSearch, find, ranked, searchIndex, type ModelIndex } from '../../src/lib/search'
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
  unlisted: [],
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
    // a network kinase no model fits: it says so (its label says it is a kinase: not said twice)
    expect(hits('X9KIN', 'entity')[0]).toMatchObject({ label: 'XK (X9KIN, kinase)', what: '', model: null, href: null, nowhere: 'no model of this snapshot fits it' })
    // one that leads somewhere has no such words
    expect(hits('GENEX9', 'entity')[0].nowhere).toBeNull()
  })

  it('an exact id leads, whatever its group: its group comes first, and Enter and the palette open it', () => {
    // every model's words hold its study key: the models match "INV-S1" too, but the study is that id
    const groups = find(index, 'INV-S1')
    expect(groups.map((g) => [g.group, g.total])).toEqual([['study', 1], ['model', 2], ['entity', 0]])
    expect(ranked(groups).map((h) => h.item.id)).toEqual(['INV-S1', 'inv-run-a', 'inv-run-b'])
    // and a run id: the model first
    expect(ranked(find(index, 'inv-run-b'))[0].item.id).toBe('inv-run-b')
    // no exact id: the order of the groups is entities, models, studies
    expect(find(index, 'GENEX1').map((g) => g.group)).toEqual(['entity', 'model', 'study'])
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

describe('every entity’s model, in one pass (bestModels)', () => {
  // the rule as first written, one entity at a time (the reference the one-pass map must agree with)
  const reference = (entity: string, idx: ModelIndex): string | null => {
    for (const study of idx.studies) {
      let best: string | null = null
      let bestRss: number | null = null
      for (const r of idx.runs) {
        if (r.study_key !== study || !r.entities.includes(entity)) continue
        const v = idx.rss.get(r.run_id) ?? null
        const d = v !== null && Number.isFinite(v) ? v : null
        if (best === null || (d !== null && (bestRss === null || d < bestRss))) [best, bestRss] = [r.run_id, d]
      }
      if (best !== null) return best
    }
    return null
  }
  it('gives the answer of the rule for every entity, on 200 invented indexes', () => {
    let seed = 7
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n)
    for (let t = 0; t < 200; t++) {
      const studies = ['INV-S1', 'INV-S2', 'INV-S3'].slice(0, 1 + rand(3))
      const ids = Array.from({ length: 6 }, (_, i) => `X0000${i}`)
      const runs = Array.from({ length: 1 + rand(6) }, (_, i) => ({ run_id: `inv-${i}`, study_key: `INV-S${1 + rand(4)}`, entities: ids.filter(() => rand(2) === 1) }))
      const rss = new Map(runs.filter(() => rand(4) > 0).map((r) => [r.run_id, [null, Number.NaN, 0, 1, 2, 2][rand(6)]] as [string, number | null]))
      const idx: ModelIndex = { studies: rand(2) ? studies : [...studies].reverse(), runs, rss, unlisted: [] }
      const map = bestModels(idx)
      for (const e of [...ids, 'X99999']) expect(bestModelFor(e, idx), `${t} ${e}`).toBe(reference(e, idx))
      expect(bestModels(idx)).toBe(map)
    }
  })
})

describe.skipIf(!haveSnapshot)('the demo snapshot', () => {
  const open = (tamper = {}) => Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT, tamper), cache: null }).then((s) => new Atlas(s))

  it('the index is built once per snapshot, from search.json and runs.json', async () => {
    const atlas = await open()
    const [a, b] = [searchIndex(atlas), searchIndex(atlas)]
    expect(a).toBe(b)
    const idx = await a
    const kinase = find(idx, 'K10001').find((g) => g.group === 'entity')!.hits[0].item
    expect(kinase).toMatchObject({ what: 'gene or kinase of a model', href: '#/model/run-open-1?entity=K10001' })
    expect(find(idx, 'Z9ZZK6').find((g) => g.group === 'entity')!.hits[0].item).toMatchObject({ href: null, nowhere: 'no model of this snapshot fits it' })
    // the study's key: the study first, though both its models match it too
    const groups = find(idx, 'Synthetic2026_atlas_open')
    expect(groups.find((g) => g.group === 'model')!.total).toBe(2)
    expect(ranked(groups)[0].item).toMatchObject({ group: 'study', href: '#/study/Synthetic2026_atlas_open' })
  })

  it('a runs.json without model_entities (an older snapshot): an entity no model is found for is not known, not unfitted', async () => {
    const without = (b: Uint8Array) => {
      const r = JSON.parse(new TextDecoder().decode(b))
      for (const run of r.runs) delete run.model_entities
      return new TextEncoder().encode(JSON.stringify(r))
    }
    const fix = (b: Uint8Array) => {
      // runs.json changed: atlas.json lists its new sha256, as a snapshot sealed that way would
      const a = JSON.parse(new TextDecoder().decode(b))
      const changed = without(new Uint8Array(readFileSync(`${SNAPSHOT}/runs/runs.json`)))
      Object.assign(a.files.find((f: { path: string }) => f.path === 'runs/runs.json'), { sha256: createHash('sha256').update(changed).digest('hex'), bytes: changed.byteLength })
      return new TextEncoder().encode(JSON.stringify(a))
    }
    const idx = await searchIndex(await open({ 'atlas.json': fix, 'runs/runs.json': without }))
    const entity = (q: string) => find(idx, q).find((g) => g.group === 'entity')!.hits[0]?.item
    expect(entity('Z9ZZK6')).toMatchObject({ href: null, nowhere: 'not known: this snapshot does not list the entities of run-open-1 and run-open-2' })
    // a measured entity its fit joins to still opens its model; the model's own kinase is not in the index at all
    expect(entity('P10002')).toMatchObject({ href: '#/model/run-open-1?entity=P10002', nowhere: null })
    expect(entity('K10001')).toBeUndefined()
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
  it('TeX’s special characters are escaped in its BibTeX, a backslash too, each once', () => {
    // single quotes: the backslash is the title's own (YAML reads no escape there)
    const c = parseCff(["title: 'C:\\atlas ~ x^2 {set} 50% & a_b #1 $5'", 'authors:', "  - name: 'Invented {Lab} \\ Co'"].join('\n'))
    expect(c.title).toBe('C:\\atlas ~ x^2 {set} 50% & a_b #1 $5')
    expect(bibtex(c)).toBe(
      '@misc{snapshot,\n  author = {Invented \\textbraceleft{}Lab\\textbraceright{} \\textbackslash{} Co},\n' +
        '  title = {{C:\\textbackslash{}atlas \\textasciitilde{} x\\textasciicircum{}2 \\textbraceleft{}set\\textbraceright{} 50\\% \\& a\\_b \\#1 \\$5}}\n}\n',
    )
  })
  it('a brace without its pair leaves the entry’s braces balanced, in the url too', () => {
    // BibTeX counts every brace, a backslash before it or not
    const out = bibtex(parseCff(["title: 'An unbalanced } title {{'", "repository-code: 'https://example.invalid/a}b{c d\\e'"].join('\n')))
    let depth = 0
    for (const ch of out) {
      depth += ch === '{' ? 1 : ch === '}' ? -1 : 0
      expect(depth).toBeGreaterThanOrEqual(0)
    }
    expect(depth).toBe(0)
    expect(out).toContain('title = {{An unbalanced \\textbraceright{} title \\textbraceleft{}\\textbraceleft{}}}')
    expect(out).toContain('url = {https://example.invalid/a%7Db%7Bc%20d%5Ce}')
  })
  it('a value that is a bare word or quoted with single quotes', () => {
    expect(parseCff("title: 'It''s invented'\nversion: atlas-2026-01-01\n")).toMatchObject({ title: "It's invented", version: 'atlas-2026-01-01' })
  })
})
