// Hash routing: every page has a permanent link that needs no server rewrite (GitHub Pages).
//   #/                     home          #/files      every file of atlas.json
//   #/site/<entity_id>     a site        #/sql        DuckDB over the Parquet tables
//   #/protein/<accession>  a protein     #/about      this snapshot
//   #/kinase/<node id>     a kinase      #/source/<derived source key>   ptmcurve curves
//   #/tf/<node id>         a TF          #/similar/<curve id>            similar curves
//   #/study/<study key>    a study       #/network/<node id>             a network neighbourhood
//   #/run/<run id>         a run
// The id is URI-encoded (curve ids hold "|"); `?k=v` after the id carries page options (hops=2, panel=…).

export const PAGES = ['home', 'site', 'protein', 'kinase', 'tf', 'study', 'run', 'network', 'files', 'sql', 'source', 'similar', 'about'] as const
export type Page = (typeof PAGES)[number]

export interface Route {
  page: Page | 'notfound'
  id: string
  params: Record<string, string>
  raw: string
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '')
  if (raw === '' || raw === '/') return { page: 'home', id: '', params: {}, raw }
  const [pathPart, query = ''] = raw.split('?', 2)
  const m = /^\/([a-z]+)(?:\/(.*))?$/.exec(pathPart)
  const params = Object.fromEntries(new URLSearchParams(query))
  if (!m || !(PAGES as readonly string[]).includes(m[1])) return { page: 'notfound', id: '', params, raw }
  let id = m[2] ?? ''
  try {
    id = decodeURIComponent(id)
  } catch {
    return { page: 'notfound', id: '', params, raw }
  }
  return { page: m[1] as Page, id, params, raw }
}

/** The link of a page: href(`site`, 'P04637-S-15-phospho') -> '#/site/P04637-S-15-phospho'. */
export function href(page: Page, id = '', params: Record<string, string | number> = {}): string {
  if (page === 'home') return '#/'
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
  return `#/${page}${id ? '/' + encodeURIComponent(id) : ''}${q ? '?' + q : ''}`
}

/** A search.json id ("site/<entity_id>", "study/<key>", …) as a link. */
export function hrefOf(pageKey: string): string {
  const i = pageKey.indexOf('/')
  return href(pageKey.slice(0, i) as Page, pageKey.slice(i + 1))
}

class Router {
  route = $state<Route>(parseHash(typeof location === 'undefined' ? '' : location.hash))
  constructor() {
    if (typeof window === 'undefined') return
    window.addEventListener('hashchange', () => {
      this.route = parseHash(location.hash)
    })
  }
}

export const router = new Router()
