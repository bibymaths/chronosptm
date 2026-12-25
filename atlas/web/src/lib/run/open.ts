// A run's .pkt.zip from the snapshot (checked against its sha256 in atlas.json), opened with the viewer's own code:
// BundleZipSource (fflate) and LoadedBundle.open, which checks the bundle's manifest and every file's sha256 in it.
import { BundleZipSource } from '../../vendor/pkv/lib/sources/zip'
import { LoadedBundle } from '../../vendor/pkv/lib/model/bundle'
import type { Snapshot } from '../data/snapshot'

export async function openRunBundle(snap: Snapshot, path: string): Promise<LoadedBundle> {
  const bytes = await snap.bytes(path)
  return LoadedBundle.open(new BundleZipSource(path.split('/').pop()!, bytes))
}
