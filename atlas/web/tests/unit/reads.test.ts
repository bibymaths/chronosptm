// How this visit read each file of the snapshot, in words (src/lib/data/reads.ts), as the Model card and Data sources
// say it: a file read from the browser's store was checked when it was downloaded and is not hashed again
// (snapshot.ts), so it is never said to be verified now. Invented paths only.
import { describe, expect, it } from 'vitest'
import { readWords, readsOf } from '../../src/lib/data/reads'
import type { FileEvent } from '../../src/lib/data/snapshot'

const ev = (path: string, kind: FileEvent['kind'], message?: string): FileEvent => ({ path, kind, bytes: 10, ms: 1, ...(message ? { message } : {}) })

describe('how a file was read, in words', () => {
  it('a file read from the browser’s store was verified when downloaded, never now', () => {
    for (const [kind, store] of [['opfs', 'OPFS'], ['cache', 'Cache Storage']] as const) {
      const w = readWords([ev('runs/inv/a.json', kind)], 'runs/inv/a.json')
      expect(w).toBe(`from this browser’s store (${store}), verified when downloaded`)
      expect(w).not.toMatch(/now/)
    }
    expect(readWords([ev('runs/inv/a.json', 'network')], 'runs/inv/a.json')).toBe('downloaded and checked against its sha256')
  })

  it('the last event of a path says it; a file not read says so', () => {
    const events = [ev('a', 'stale'), ev('a', 'network'), ev('b', 'refused'), ev('c', 'failed', 'HTTP 404')]
    expect(readWords(events, 'a')).toBe('downloaded and checked against its sha256')
    expect(readWords(events, 'b')).toBe('refused: its sha256 is not the one atlas.json lists')
    expect(readWords(events, 'c')).toBe('could not be read: HTTP 404')
    expect(readWords([ev('a', 'stale')], 'a')).toBe('a stored copy of the wrong size was dropped; downloaded again')
    expect(readWords([ev('a', 'updated')], 'a')).toBe('not used: this snapshot was updated since this page read it')
    expect(readWords(events, 'd')).toBe('not read in this visit')
  })

  it('every file once, in the order this visit first read it, with its last event', () => {
    const events = [ev('b', 'opfs'), ev('a', 'stale'), ev('a', 'network'), ev('b', 'opfs')]
    expect(readsOf(events)).toEqual([
      { path: 'b', kind: 'opfs', words: 'from this browser’s store (OPFS), verified when downloaded' },
      { path: 'a', kind: 'network', words: 'downloaded and checked against its sha256' },
    ])
  })
})
