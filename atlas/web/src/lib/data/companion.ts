// A companion bundle of a run (.kinopt.zip, .tfopt.zip) or the run's own .pkt.zip, read from the snapshot: the zip is
// checked against its sha256 in atlas.json (Snapshot.bytes), then its Parquet tables are read as rows. Nothing is
// computed here.
import { parquetMetadataAsync, parquetReadObjects } from 'hyparquet'
import { BundleZipSource } from '../../vendor/pkv/lib/sources/zip'
import { compressors } from './parquet'
import type { Snapshot } from './snapshot'

export class Companion {
  private cache = new Map<string, Promise<Record<string, unknown>[]>>()
  manifest: Record<string, any> | null = null
  constructor(
    readonly path: string,
    readonly sha256: string,
    readonly src: BundleZipSource,
  ) {}

  static async open(snap: Snapshot, path: string): Promise<Companion> {
    const bytes = await snap.bytes(path)
    const c = new Companion(path, snap.entry(path)!.sha256, new BundleZipSource(path.split('/').pop()!, bytes))
    try {
      c.manifest = JSON.parse(new TextDecoder().decode(await c.src.read('manifest.json')))
    } catch {
      c.manifest = null
    }
    return c
  }

  has(file: string): boolean {
    return this.src.list().includes(file)
  }
  tables(): string[] {
    return this.src
      .list()
      .filter((p) => p.startsWith('tables/') && p.endsWith('.parquet'))
      .map((p) => p.slice(7, -8))
      .sort()
  }

  table(name: string): Promise<Record<string, unknown>[]> {
    let p = this.cache.get(name)
    if (!p) {
      p = (async () => {
        const buf = await this.src.read(`tables/${name}.parquet`)
        const file = { byteLength: buf.byteLength, slice: (s: number, e?: number) => buf.slice(s, e) }
        const metadata = await parquetMetadataAsync(file)
        const rows = (await parquetReadObjects({ file, metadata, compressors })) as Record<string, unknown>[]
        for (const r of rows) for (const k in r) if (typeof r[k] === 'bigint') r[k] = Number(r[k])
        return rows
      })()
      this.cache.set(name, p)
      p.catch(() => this.cache.delete(name))
    }
    return p
  }
}
