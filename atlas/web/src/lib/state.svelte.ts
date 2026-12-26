// The site's state: the snapshot (once atlas.json is read), capabilities, and every file event — refusals above all,
// which are shown at once and never hidden; a refusal because the snapshot was replaced since the page read it is said
// once, as that; so is a page whose site was updated while it loaded.
import { Snapshot, type FileEvent } from './data/snapshot'
import { Atlas } from './data/atlas'
import type { Caps } from './platform/caps'
import type { SwState } from './platform/sw-register'

class SiteState {
  atlas = $state.raw<Atlas | null>(null)
  loadError = $state<string | null>(null)
  caps = $state.raw<Caps | null>(null)
  sw = $state.raw<SwState | null>(null)
  refused = $state<FileEvent[]>([])
  /** a file was refused because the snapshot was replaced since this page read atlas.json (snapshot.ts) */
  updated = $state(false)
  /** the site was updated under this page: its own files did not match it while it loaded, even after waiting for the
   *  new service worker (wasm/load.ts), or its version is no longer served (public/sw.js version-gone) */
  siteUpdated = $state<'loading' | 'open' | null>(null)
  failed = $state<FileEvent[]>([])
  events = $state.raw<FileEvent[]>([])

  async load(base = './data/') {
    try {
      const snap = await Snapshot.load({
        base,
        onEvent: (e) => {
          this.events = [...this.events, e]
          if (e.kind === 'refused' && !this.refused.some((x) => x.path === e.path)) this.refused = [...this.refused, e]
          if (e.kind === 'failed') this.failed = [...this.failed, e]
          if (e.kind === 'updated') this.updated = true
        },
      })
      this.atlas = new Atlas(snap)
    } catch (e) {
      this.loadError = (e as Error).message
    }
  }
}

export const site = new SiteState()
