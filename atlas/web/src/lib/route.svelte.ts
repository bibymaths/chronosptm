// Hash routing: three pages, each with a permanent link that needs no server rewrite (GitHub Pages).
//   #/                     Home
//   #/study/<study key>    a study
//   #/model/<run id>       the Explorer of a run's fitted model
// The id is URI-encoded; `?k=v` after the id carries page options (the Explorer's view, lib/explore/url.ts).
//
// Old links keep working (the Zenodo release and the docs carry them): #/run/<id> lands on #/model/<id>; #/protein/<acc>,
// #/site/<id>, #/tf/<id> and #/kinase/<id> on the Explorer of the entity's best model, at that entity (bestModelFor in
// search.ts), or, when no model of the snapshot fits it, on Home with a line that names it and says so; every other link
// (about, files, sql, network, source, similar, or one the site never had) on Home, with one line that says where the
// page went. The old link is replaced, not kept as a page to go back to.

export const PAGES = ['home', 'study', 'model'] as const
export type Page = (typeof PAGES)[number]
/** The pages the site had before its three: links to them still land (`moved`). */
export const OLD_PAGES = ['site', 'protein', 'kinase', 'tf', 'run', 'network', 'files', 'sql', 'source', 'similar', 'about'] as const
export type OldPage = (typeof OLD_PAGES)[number]

export const MOVED_TO_EXPLORER = 'That page moved into the Explorer.'
export const MOVED_TO_DATA_SOURCES = "That page moved into Home's Data sources."
/** what search says of an entity no model of the snapshot fits (search.ts), and an old link to one */
export const NO_MODEL_FITS = 'no model of this snapshot fits it'
/** The line Home shows for an old link to an entity no model fits: where the page went, and why it opens nothing. */
export const movedNowhere = (entity: string) => `That page moved into the Explorer, which has nothing to open for ${entity}: ${NO_MODEL_FITS}.`

/** Where an old link goes: a run's model, the best model of an entity (once it is known), or Home with a notice. */
export type Moved = { to: 'model'; id: string } | { to: 'entity'; entity: string } | { to: 'home'; notice: string }

export interface Route {
  page: Page | 'moved'
  id: string
  params: Record<string, string>
  raw: string
  /** for an old link (page 'moved'): where it goes */
  moved?: Moved
}

function movedOf(page: string, id: string): Moved {
  if (page === 'run' && id) return { to: 'model', id }
  if ((page === 'protein' || page === 'site' || page === 'tf' || page === 'kinase') && id) return { to: 'entity', entity: id }
  return { to: 'home', notice: page === 'about' ? MOVED_TO_DATA_SOURCES : MOVED_TO_EXPLORER }
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '')
  if (raw === '' || raw === '/') return { page: 'home', id: '', params: {}, raw }
  const [pathPart, query = ''] = raw.split('?', 2)
  const m = /^\/([a-z]+)(?:\/(.*))?$/.exec(pathPart)
  const params = Object.fromEntries(new URLSearchParams(query))
  const old = (page = '', id = ''): Route => ({ page: 'moved', id, params, raw, moved: movedOf(page, id) })
  if (!m) return old()
  let id = m[2] ?? ''
  try {
    id = decodeURIComponent(id)
  } catch {
    return old()
  }
  if ((PAGES as readonly string[]).includes(m[1])) return { page: m[1] as Page, id, params, raw }
  return old(m[1], id)
}

/** The link of a page: href('model', 'run-1', { entity: 'P04637' }) -> '#/model/run-1?entity=P04637'. An old page's
 *  link (still made by the study page's tables) lands through `moved`. */
export function href(page: Page | OldPage, id = '', params: Record<string, string | number> = {}): string {
  if (page === 'home') return '#/'
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
  return `#/${page}${id ? '/' + encodeURIComponent(id) : ''}${q ? '?' + q : ''}`
}

/** Where an old link lands, and the line Home shows for it (null: none). `best` is the entity's best model
 *  (bestModelFor), null when none is found; `known` false when that does not mean no model fits it (the snapshot does
 *  not list every model's entities, or its models could not be read): Home then says only where the page went. */
export function landing(m: Moved, best: string | null = null, known = true): { hash: string; notice: string | null } {
  if (m.to === 'model') return { hash: href('model', m.id), notice: null }
  if (m.to === 'entity' && best !== null) return { hash: href('model', best, { entity: m.entity }), notice: null }
  if (m.to === 'entity') return { hash: '#/', notice: known ? movedNowhere(m.entity) : MOVED_TO_EXPLORER }
  return { hash: '#/', notice: m.to === 'home' ? m.notice : MOVED_TO_EXPLORER }
}

class Router {
  route = $state<Route>(parseHash(typeof location === 'undefined' ? '' : location.hash))
  /** the line a page shows after the visitor was sent there (Home, after an old link landed on it; a model, after the
   *  model switcher left a change behind): until it is dismissed or the visitor goes on */
  notice = $state<string | null>(null)
  constructor() {
    if (typeof window === 'undefined') return
    window.addEventListener('hashchange', () => {
      this.notice = null
      this.route = parseHash(location.hash)
    })
  }

  /** Lands an old link: its entry in the history becomes where it went (a page to go back to is the one before). */
  land(to: { hash: string; notice: string | null }) {
    history.replaceState(history.state, '', to.hash)
    this.notice = to.notice
    this.route = parseHash(location.hash)
  }

  /** Opens a page as a new entry in the history (Back returns to this one), with the line it shows (null: none). */
  go(hash: string, notice: string | null = null) {
    history.pushState(history.state, '', hash)
    this.notice = notice
    this.route = parseHash(location.hash)
  }
}

export const router = new Router()
