import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Snapshot, IntegrityError, NotListedError, SnapshotUpdatedError, type FileEvent } from '../../src/lib/data/snapshot'
import { readRows } from '../../src/lib/data/parquet'
import { groupMayHold } from '../../src/lib/data/parquet-decode'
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

// A tab left open across a snapshot deploy: its atlas.json is the old one, and every file it has not read yet comes
// from the new snapshot, so its sha256 differs. atlas.json is read again once, compared with the bytes the page read
// (never used), and the refusal says the snapshot was updated, not that the file was tampered with.
describe.skipIf(!haveSnapshot)('a tab left open across a snapshot deploy', () => {
  afterEach(() => vi.unstubAllGlobals())
  const FILE = 'export/studies.parquet'
  const OTHER = 'export/measurements.parquet'
  const flip = (b: Uint8Array) => { const c = b.slice(); c[100] ^= 1; return c }
  /** The demo snapshot, until `deployed`: then a new atlas.json (another snapshot id) and new bytes for every file. */
  const server = () => {
    const log: string[] = []
    const h = { deployed: false, log, fetcher: (u: string) => (h.deployed ? folderFetcher(SNAPSHOT, { 'atlas.json': (b) => new TextEncoder().encode(new TextDecoder().decode(b).replace('"atlas-2026-01-01"', '"atlas-2026-02-01"')), [FILE]: flip, [OTHER]: flip }, log) : folderFetcher(SNAPSHOT, {}, log))(u) }
    return h
  }
  it('says the snapshot was updated, in place of the integrity wording; nothing from the file is used', async () => {
    const h = server()
    const events: FileEvent[] = []
    const s = await Snapshot.load({ base: './data/', fetcher: h.fetcher, cache: null, onEvent: (e) => events.push(e) })
    h.deployed = true
    const err = await s.bytes(FILE).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SnapshotUpdatedError)
    expect((err as Error).message).toBe('This snapshot was updated. Reload the page to see the new one.')
    expect((err as Error).message).not.toMatch(/sha256|refused/)
    expect(events.map((e) => [e.path, e.kind])).toEqual([[FILE, 'updated']])
    expect(events[0].message).toBe('This snapshot was updated. Reload the page to see the new one.')
    expect(h.log.filter((p) => p === 'atlas.json')).toHaveLength(2)
    // nothing of the refused file is kept: the next read refuses it again; atlas.json is not read a third time
    await expect(s.bytes(FILE)).rejects.toBeInstanceOf(SnapshotUpdatedError)
    await expect(s.bytes(OTHER)).rejects.toBeInstanceOf(SnapshotUpdatedError)
    expect(h.log.filter((p) => p === 'atlas.json')).toHaveLength(2)
  })
  it('the page says it once, as that, and lists no refusal (site state, Banners.svelte)', async () => {
    const h = server()
    vi.stubGlobal('fetch', (u: string | URL) => h.fetcher(String(u)))
    const { site } = await import('../../src/lib/state.svelte')
    await site.load('./data/')
    expect(site.atlas).not.toBeNull()
    h.deployed = true
    await expect(site.atlas!.snap.bytes(FILE)).rejects.toBeInstanceOf(SnapshotUpdatedError)
    await expect(site.atlas!.snap.bytes(OTHER)).rejects.toBeInstanceOf(SnapshotUpdatedError)
    expect(site.updated).toBe(true)
    expect(site.refused).toEqual([])
    const banners = readFileSync(join(__dirname, '../../src/lib/ui/Banners.svelte'), 'utf8')
    expect(banners).toMatch(/\{#if site\.updated\}\s*<div[^>]*data-testid="updated">This snapshot was updated\. Reload the page to see the new one\.<\/div>/)
  })
  it('keeps the integrity wording when atlas.json did not change', async () => {
    const log: string[] = []
    const events: FileEvent[] = []
    const s = await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT, { [FILE]: flip }, log), cache: null, onEvent: (e) => events.push(e) })
    const err = await s.bytes(FILE).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IntegrityError)
    expect(err).not.toBeInstanceOf(SnapshotUpdatedError)
    expect((err as Error).message).toMatch(new RegExp(`^${FILE} was refused: its sha256 is [0-9a-f]{64}, atlas.json lists [0-9a-f]{64}$`))
    expect(events.map((e) => e.kind)).toEqual(['refused'])
    expect(log.filter((p) => p === 'atlas.json')).toHaveLength(2)
  })
  it('keeps the integrity wording when atlas.json cannot be read again', async () => {
    let online = true
    const disk = folderFetcher(SNAPSHOT, { [FILE]: flip })
    const s = await Snapshot.load({ base: './data/', fetcher: (u) => (online || !u.endsWith('atlas.json') ? disk(u) : Promise.reject(new TypeError('offline'))), cache: null })
    online = false
    const err = await s.bytes(FILE).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IntegrityError)
    expect(err).not.toBeInstanceOf(SnapshotUpdatedError)
  })
})
