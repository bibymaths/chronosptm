// "Cite this snapshot" (Home), from the snapshot's own CITATION.cff (atlas/build/release.py writes it; what it holds is
// docs/atlas/citing.md): the title, the version (the snapshot's name), the release date (the date in its name), the
// authors, the repository, the licence when it states one, and the DOIs of the snapshot's studies. Nothing is added: a
// field the file does not state is left out of the citation.
//
// The file is read as release.py writes it: top-level `key: value` lines, the `authors` and `identifiers` lists as
// `  - key: value` items with `    key: value` lines under them, each value a JSON string (or a bare word).

export interface CffAuthor {
  'family-names'?: string
  'given-names'?: string
  /** an author that is an organisation */
  name?: string
}

export interface Cff {
  title?: string
  version?: string
  'date-released'?: string
  'repository-code'?: string
  license?: string
  type?: string
  authors: CffAuthor[]
  identifiers: { type?: string; value?: string; description?: string }[]
}

function value(raw: string): string {
  const v = raw.trim()
  if (v.startsWith('"')) {
    try {
      return String(JSON.parse(v))
    } catch {
      return v.slice(1, v.endsWith('"') ? -1 : undefined)
    }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length > 1) return v.slice(1, -1).replaceAll("''", "'")
  return v
}

/** The fields of a CITATION.cff the citation needs. */
export function parseCff(text: string): Cff {
  const out: Cff = { authors: [], identifiers: [] }
  let list: Record<string, string>[] | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const top = /^([A-Za-z][\w-]*):(.*)$/.exec(line)
    if (top) {
      const [, key, rest] = top
      list = null
      if (rest.trim() === '' && (key === 'authors' || key === 'identifiers')) list = out[key] as Record<string, string>[]
      else if (rest.trim() !== '') (out as unknown as Record<string, unknown>)[key] = value(rest)
      continue
    }
    const item = /^\s+-\s+([A-Za-z][\w-]*):(.*)$/.exec(line)
    if (item && list) {
      list.push({ [item[1]]: value(item[2]) })
      continue
    }
    const more = /^\s+([A-Za-z][\w-]*):(.*)$/.exec(line)
    if (more && list?.length) list[list.length - 1][more[1]] = value(more[2])
  }
  return out
}

/** "Family, G." (APA); an organisation by its name. */
function apaName(a: CffAuthor): string | null {
  if (a.name) return a.name
  const family = a['family-names']
  if (!family) return null
  const initials = (a['given-names'] ?? '').split(/[\s-]+/).filter(Boolean).map((p) => `${p[0]}.`).join(' ')
  return initials ? `${family}, ${initials}` : family
}

/** The citation in APA style, as GitHub writes one from a CITATION.cff: "Authors (year). Title (Version v) [Data
 *  set]. URL". Each part only when the file states it ("n.d." for no date, as APA writes it). */
export function citation(c: Cff): string {
  const names = c.authors.map(apaName).filter((x): x is string => !!x)
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}` : (names[0] ?? '')
  const year = /^(\d{4})/.exec(c['date-released'] ?? '')?.[1]
  const parts = [
    who ? `${who} (${year ?? 'n.d.'}).` : year ? `(${year}).` : '',
    [c.title, c.version ? `(Version ${c.version})` : '', c.type === 'dataset' ? '[Data set]' : ''].filter(Boolean).join(' ') + (c.title ? '.' : ''),
    c['repository-code'] ?? '',
  ]
  return parts.filter((p) => p && p !== '.').join(' ')
}

/** TeX's special characters escaped, in one pass over the text (so the braces an escape writes are never escaped
 *  again): a backslash, ~, ^ and the two braces as their text commands (BibTeX counts every brace, so `\{` alone
 *  would leave an entry unbalanced), & % $ # _ with a backslash before them */
const TEX_WORDS: Record<string, string> = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', '{': '\\textbraceleft{}', '}': '\\textbraceright{}' }
const tex = (s: string) => s.replace(/[\\~^&%$#_{}]/g, (ch) => TEX_WORDS[ch] ?? `\\${ch}`)
/** A URL as the url field takes it (it is not TeX text): what would break the entry, percent-encoded */
const texUrl = (u: string) => u.replace(/[{}\\\s]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

/** The citation as a BibTeX @misc entry, keyed by the version (the snapshot's name). */
export function bibtex(c: Cff): string {
  const authors = c.authors.map((a) => a.name ?? [a['family-names'], a['given-names']].filter(Boolean).join(', ')).filter(Boolean)
  const year = /^(\d{4})/.exec(c['date-released'] ?? '')?.[1]
  const fields: [string, string | undefined][] = [
    ['author', authors.length ? authors.map(tex).join(' and ') : undefined],
    ['title', c.title ? `{${tex(c.title)}}` : undefined],
    ['year', year],
    ['version', c.version ? tex(c.version) : undefined],
    ['url', c['repository-code'] === undefined ? undefined : texUrl(c['repository-code'])],
  ]
  const key = (c.version ?? 'snapshot').replace(/[^A-Za-z0-9_.:-]/g, '-')
  return `@misc{${key},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}\n`
}
