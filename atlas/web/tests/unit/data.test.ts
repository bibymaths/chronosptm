import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { Snapshot, IntegrityError, NotListedError } from '../../src/lib/data/snapshot'
import { readRows, groupMayHold } from '../../src/lib/data/parquet'
import { Atlas } from '../../src/lib/data/atlas'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'
import { rowGroupsParquet } from './fixtures'
import { sha256Hex } from '../../src/lib/data/sha256'

const load = (tamper = {}, log: string[] = []) => Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT, tamper, log), cache: null })

describe('sha256', () => {
  it('matches node crypto', async () => {
    const b = new TextEncoder().encode('chronosptm atlas')
    expect(await sha256Hex(b)).toBe(createHash('sha256').update(b).digest('hex'))
  })
})

describe('row-group pruning', () => {
  it('skips groups whose min/max cannot hold the value, keeps nulls null', async () => {
    const bytes = rowGroupsParquet()
    const sha = createHash('sha256').update(bytes).digest('hex')
    const atlas = { format: 'chronosptm-atlas/1', snapshot: 'test', files: [{ path: 'rg.parquet', bytes: bytes.length, sha256: sha, kind: 'measured' }], licences: [], sections: {}, joins: [], left_out: [], similarity: null, bytes: 0, limits: {}, sources: {} }
    const fetcher = async (u: string) => new Response((u.endsWith('atlas.json') ? new TextEncoder().encode(JSON.stringify(atlas)) : bytes) as BodyInit)
    const s = await Snapshot.load({ fetcher, cache: null })
    const stats = { groups: 0, read: 0 }
    const rows = await readRows<{ entity_id: string; value: number | null }>(s, 'rg.parquet', { entity_id: 'X0004-S-13-phospho' }, stats)
    expect(rows.map((r) => r.entity_id)).toEqual(['X0004-S-13-phospho'])
    expect(rows[0].value).toBe(1.3)
    expect(stats.groups).toBe(8)
    expect(stats.read).toBe(1)
    const nulls = await readRows<{ value: number | null }>(s, 'rg.parquet', { entity_id: 'X0000-S-0-phospho' })
    expect(nulls[0].value).toBeNull()
  })
  it('groupMayHold', () => {
    expect(groupMayHold({ min_value: 'B', max_value: 'D' }, 'C', 4)).toBe(true)
    expect(groupMayHold({ min_value: 'B', max_value: 'D' }, 'E', 4)).toBe(false)
    expect(groupMayHold(undefined, 'E', 4)).toBe(true)
    expect(groupMayHold({ null_count: 0 }, null, 4)).toBe(false)
  })
})

describe.skipIf(!haveSnapshot)('demo snapshot', () => {
  it('loads atlas.json and verifies a file', async () => {
    const s = await load()
    expect(s.atlas.format).toBe('chronosptm-atlas/1')
    const studies = await new Atlas(s).studies()
    expect(studies.length).toBe(s.atlas.sections.export.studies)
  })
  it('refuses a tampered file and never parses it', async () => {
    const s = await load({ 'export/studies.parquet': (b: Uint8Array) => { const c = b.slice(); c[100] ^= 1; return c } })
    await expect(s.bytes('export/studies.parquet')).rejects.toBeInstanceOf(IntegrityError)
    await expect(new Atlas(s).studies()).rejects.toThrow(/refused/)
    expect(s.stats.refused).toBeGreaterThan(0)
  })
  it('refuses a file atlas.json does not list', async () => {
    const s = await load()
    await expect(s.bytes('export/not-there.parquet')).rejects.toBeInstanceOf(NotListedError)
  })
  it('measured rows keep null as null', async () => {
    const a = new Atlas(await load())
    const rows = await a.measurements('P10001')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.entity_id === 'P10001')).toBe(true)
    expect(rows.some((r) => r.sigma === null)).toBe(true)
  })
})
