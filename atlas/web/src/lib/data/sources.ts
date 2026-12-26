// The words of the Data sources drawer (lib/ui/DataSources.svelte), from atlas.json's own records. A source's
// versions each under its own name: `version` is the package's, `api_version` an API's ("API 1.3"), and one never
// stands in for the other. A licence record without ".;" after an attribution that ends a sentence. A study's citation
// as export/studies.parquet gives it; a file that could not be read is said, never "no citation was given".
import { P } from './atlas'
import type { LicenceRecord, Study } from './types'

/** Between the parts of a line: one space each side (built as text, so no markup trims it). */
export const SEP = ' · '

/** A part of a source's line: words, then a value set in monospace (a commit, a sha256). */
export interface Part {
  text: string
  mono?: string
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : null)

/** A source of atlas.json `sources`, in parts: the name is set apart, then its version and tag, then its API version,
 *  commit and sha256, then its repository (a link) and what it is. */
export function sourceLine(name: string, s: Record<string, unknown>): { version: string | null; tag: string | null; parts: Part[]; repository: string | null; what: string | null } {
  // installed: the versions of the packages the gather ran with, by name (none is the source's own)
  if (name === 'installed') return { version: null, tag: null, parts: [], repository: null, what: `the packages the gather ran with: ${Object.entries(s).map(([k, v]) => `${k} ${String(v)}`).join(', ')}` }
  const api = str(s.api_version), commit = str(s.commit), sha256 = str(s.sha256)
  const parts: Part[] = [
    ...(api ? [{ text: `API ${api}` }] : []),
    ...(commit ? [{ text: 'commit ', mono: commit }] : []),
    ...(sha256 ? [{ text: 'sha256 ', mono: sha256 }] : []),
  ]
  return { version: str(s.version), tag: str(s.tag), parts, repository: str(s.repository), what: str(s.what) }
}

/** The name and the version and tag after it: "alignwave 0.1.0 (tag v0.1.0)". */
export const sourceHead = (l: { version: string | null; tag: string | null }) => `${l.version ? ` ${l.version}` : ''}${l.tag ? ` (tag ${l.tag})` : ''}`

/** A source's line as plain text, as the drawer shows it (without its "what"). */
export function sourceText(name: string, s: Record<string, unknown>): string {
  const l = sourceLine(name, s)
  return [`${name}${sourceHead(l)}`, ...l.parts.map((p) => `${p.text}${p.mono ?? ''}`), ...(l.repository ? ['source'] : [])].join(SEP)
}

/** A licence record's licence and attribution, as atlas.json states them (its DOI is a link after it); null without a
 *  record. */
export function licenceWords(l: LicenceRecord | null | undefined): string | null {
  if (!l) return null
  return [`licence ${l.license ?? 'not stated'}`, ...(l.attribution ? [`attribution: ${l.attribution}`] : [])].join(SEP)
}

/** A study's citation in words: the studies as read, 'absent' where the snapshot has no studies file, an Error where it
 *  could not be read; null while it is read. */
export function citationWords(read: Study[] | Error | 'absent' | null, key: string): string | null {
  if (read === null) return null
  if (read === 'absent') return `citation: the snapshot has no ${P.studies}`
  if (read instanceof Error) return `citation: ${P.studies} could not be read (${read.message})`
  const study = read.find((s) => s.study_key === key)
  if (!study) return `citation: ${P.studies} does not list this study`
  return `citation: ${study.citation ?? 'no citation was given'}`
}
