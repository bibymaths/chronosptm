// Similarity in the browser's code path (src/lib/similarity, atlas-core's wasm kernels) against the precomputed
// top-k of the demo snapshot (INVENTED data): rows and distances must be equal bit for bit, on every module.
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import { SimilarityData } from '../../src/lib/similarity/data'
import { compareQuery, InlineDistancer } from '../../src/lib/similarity/search'
import { AtlasCore, ISA_CODE, type Isa } from '../../src/lib/wasm/atlas-core'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const manifestPath = 'public/wasm/manifest.json'
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { modules: {} }
const mod = (isa: Isa) => manifest.modules[`atlas/atlas-core-${isa}.wasm`]
const have = (['scalar', 'simd128', 'relaxed'] as Isa[]).every((i) => mod(i) && !mod(i).missing)

async function core(isa: Isa) {
  const m = mod(isa)
  const b = new Uint8Array(readFileSync(`public/${m.path}`))
  expect(createHash('sha256').update(b).digest('hex')).toBe(m.sha256)
  return AtlasCore.create(b, isa)
}
const bits = (a: number[]) => Array.from(new Uint32Array(Float32Array.from(a).buffer))

describe.skipIf(!haveSnapshot || !have)('similarity: browser top-k = precomputed, bit for bit', () => {
  it('every row, every module and every instruction set it has', async () => {
    const atlas = new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))
    expect(atlas.hasSimilarity()).toBe(true)
    const data = await SimilarityData.load(atlas)
    expect(data.n).toBeGreaterThan(0)
    for (const isa of ['scalar', 'simd128', 'relaxed'] as Isa[]) {
      const c = await core(isa)
      const codes = isa === 'relaxed' ? [4, 3, 0] : isa === 'simd128' ? [3, 0] : [0]
      expect(c.isaCode).toBe(ISA_CODE[isa])
      for (const code of codes) {
        c.setIsa(code)
        for (let i = 0; i < data.n; i++) {
          // the row's own search, leaving out the candidates of its own study and entity, as atlas-build does
          const g = data.groups[i]
          const got = await compareQuery(data, c, new InlineDistancer(c), data.query(i), (row) => data.groups[row] === g, data.searchPools(i, false))
          const want = data.precomputed(i)
          expect(got.neighbours.map((n) => n.row), `row ${i} ${isa}/${code}`).toEqual(want.map((n) => n.row))
          expect(bits(got.neighbours.map((n) => n.dist)), `row ${i} ${isa}/${code}`).toEqual(bits(want.map((n) => n.dist)))
        }
      }
    }
  })
})
