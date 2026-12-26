// The vendored livegraph viewer (MIT, Copyright (c) 2026 Aditya Mishra), loaded on demand: the dynamic import keeps it
// and its stylesheet out of the main chunk. viewer.js is not a module; it puts LiveGraph on the global object.
import type { LiveGraphApi } from '../../vendor/livegraph/livegraph'

export async function loadLiveGraph(): Promise<LiveGraphApi> {
  // @ts-expect-error viewer.js is a plain script with no declaration of its own: livegraph.d.ts types what it sets
  const viewer = import('../../vendor/livegraph/viewer.js')
  await Promise.all([viewer, import('../../vendor/livegraph/viewer.css')])
  return (globalThis as unknown as { LiveGraph: LiveGraphApi }).LiveGraph
}
