// Which of this visit's file reads Data sources marks as bad: those whose file the page did not use (refused: not the
// sha256 atlas.json lists; failed: not read; updated: the snapshot was replaced since the page read atlas.json). Each
// keeps its own words (data/reads.ts); every kind of FileEvent is listed here, so a new one is styled on purpose.
import type { FileEvent } from '../data/snapshot'

const BAD: Record<FileEvent['kind'], boolean> = {
  network: false,
  opfs: false,
  cache: false,
  stale: false,
  refused: true,
  failed: true,
  updated: true,
}

export const badRead = (kind: FileEvent['kind']): boolean => BAD[kind]
