// Which reads Data sources marks as bad (lib/ui/readStyle.ts): a file the page did not use, whatever the reason.
import { describe, expect, it } from 'vitest'
import { badRead } from '../../src/lib/ui/readStyle'

describe('a read marked bad in Data sources', () => {
  it('is one the page did not use: refused, failed, or the snapshot updated since the page read atlas.json', () => {
    for (const kind of ['refused', 'failed', 'updated'] as const) expect(badRead(kind), kind).toBe(true)
    for (const kind of ['network', 'opfs', 'cache', 'stale'] as const) expect(badRead(kind), kind).toBe(false)
  })
})
