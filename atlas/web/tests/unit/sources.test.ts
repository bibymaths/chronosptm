import { Atlas } from '../../src/lib/data/atlas'
// The words of the Data sources drawer (src/lib/data/sources.ts), in node: a source's versions each under its own
// name (an API version is never shown as the version of the package), the licence record without ".;", and a
// citation that could not be read said as such, never as "no citation was given". INVENTED names and values.
import { describe, expect, it } from 'vitest'
import { citationWords, licenceWords, sourceLine, sourceText, SEP } from '../../src/lib/data/sources'
import type { Study } from '../../src/lib/data/types'

describe('a source of the snapshot', () => {
  it('an API version is "API <v>", never the version of the package', () => {
    const l = sourceLine('exporter', { api_version: '1.3', sha256: 'ab'.repeat(32) })
    expect(l.version).toBeNull()
    expect(l.parts.map((p) => p.text)).toEqual(['API 1.3', 'sha256 '])
    expect(sourceText('exporter', { api_version: '1.3', sha256: 'ab'.repeat(32) })).toBe(`exporter · API 1.3 · sha256 ${'ab'.repeat(32)}`)
  })

  it('a version and an API version are both shown, each by its name; one never stands in for the other', () => {
    expect(sourceText('pkg', { version: '0.2.0', api_version: '2' })).toBe('pkg 0.2.0 · API 2')
    expect(sourceText('pkg', { version: '0.2.0' })).toBe('pkg 0.2.0')
    expect(sourceText('pkg', {})).toBe('pkg')
  })

  it('a tag, a commit and the repository, one space each side of every "·"', () => {
    const s = { version: '0.1.0', tag: 'v0.1.0', commit: 'c0ffee', repository: 'https://example.invalid/pkg' }
    expect(sourceText('pkg', s)).toBe('pkg 0.1.0 (tag v0.1.0) · commit c0ffee · source')
    expect(sourceLine('pkg', s).repository).toBe('https://example.invalid/pkg')
    expect(SEP).toBe(' · ')
  })

  it('the installed packages are what the gather ran with', () => {
    expect(sourceLine('installed', { 'pkg-a': '1.0', 'pkg-b': '2.1' }).what).toBe('the packages the gather ran with: pkg-a 1.0, pkg-b 2.1')
    expect(sourceLine('installed', { 'pkg-a': '1.0' }).version).toBeNull()
  })
})

describe('a licence record', () => {
  it('the one-line record of the exports has no ".;" either', () => {
    const at = new Atlas({ atlas: { licences: [{ scope: 'run', key: 'r1', license: 'CC-BY-4.0', attribution: 'Invented data; no source article.', doi: '10.0000/x' }, { scope: 'run', key: 'r2', license: 'CC0', attribution: 'No DOI here.', doi: null }] } } as never)
    expect(at.licenceLine('run', 'r1')).toBe('run r1: licence CC-BY-4.0; attribution: Invented data; no source article; DOI 10.0000/x')
    expect(at.licenceLine('run', 'r2')).toBe('run r2: licence CC0; attribution: No DOI here.')
  })
  it('its licence and attribution as stated, with no ".;" after an attribution that ends a sentence', () => {
    const w = licenceWords({ scope: 'run', key: 'r1', license: 'CC-BY-4.0', attribution: 'Invented data; no source article.', doi: '10.0000/x' })
    expect(w).toBe('licence CC-BY-4.0 · attribution: Invented data; no source article.')
    expect(w).not.toMatch(/\.;/)
    expect(licenceWords({ scope: 'study', key: 's1', license: null, attribution: null, doi: null })).toBe('licence not stated')
    expect(licenceWords(undefined)).toBeNull()
  })
})

describe('a study’s citation', () => {
  const study = (key: string, citation: string | null) => ({ study_key: key, citation }) as unknown as Study
  it('a citation the export gives, and one it does not', () => {
    expect(citationWords([study('S1', 'An invented citation (2026)')], 'S1')).toBe('citation: An invented citation (2026)')
    expect(citationWords([study('S1', null)], 'S1')).toBe('citation: no citation was given')
  })
  it('a file that could not be read is said, never "no citation was given"', () => {
    const w = citationWords(new Error('HTTP 404'), 'S1')
    expect(w).toBe('citation: export/studies.parquet could not be read (HTTP 404)')
    expect(citationWords('absent', 'S1')).toBe('citation: the snapshot has no export/studies.parquet')
    expect(citationWords([study('S2', 'x')], 'S1')).toBe('citation: export/studies.parquet does not list this study')
    expect(citationWords(null, 'S1')).toBeNull()
  })
})
