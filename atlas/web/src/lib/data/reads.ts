// How this visit read each file of the snapshot, in words, from the snapshot's file events (snapshot.ts FileEvent, kept
// by state.svelte.ts): the Model card's files and the Data sources' list say it. A file is hashed once, as it comes from
// the network; one read back from this browser's store (OPFS, or Cache Storage) was checked when it was downloaded and
// is not hashed again, so it is never said to be verified now.
import type { FileEvent } from './snapshot'

export const NOT_READ = 'not read in this visit'

const words = (e: FileEvent): string => {
  switch (e.kind) {
    case 'network':
      return 'downloaded and checked against its sha256'
    case 'opfs':
      return 'from this browser’s store (OPFS), verified when downloaded'
    case 'cache':
      return 'from this browser’s store (Cache Storage), verified when downloaded'
    case 'refused':
      return 'refused: its sha256 is not the one atlas.json lists'
    case 'failed':
      return `could not be read${e.message ? `: ${e.message}` : ''}`
    case 'stale':
      return 'a stored copy of the wrong size was dropped; downloaded again'
    case 'updated':
      return 'not used: this snapshot was updated since this page read it'
  }
}

/** How a file was read: its last event in this visit, in words; NOT_READ when it has none. */
export function readWords(events: readonly FileEvent[], path: string): string {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].path === path) return words(events[i])
  return NOT_READ
}

/** Every file this visit read, once, in the order it was first read, with its last event. */
export function readsOf(events: readonly FileEvent[]): { path: string; kind: FileEvent['kind']; words: string }[] {
  const last = new Map<string, FileEvent>()
  for (const e of events) {
    // a later event of the path replaces the earlier, at the place the path was first read
    last.set(e.path, e)
  }
  return [...last.values()].map((e) => ({ path: e.path, kind: e.kind, words: words(e) }))
}
