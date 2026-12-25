// A similarity worker: its own atlas-core instance; computes the distances of one query to a slice of candidates.
// Messages: {type: 'init', module, isa} once, with the module the page compiled from checked bytes; then
// {type: 'distances', id, job}. The candidate arrays arrive as views
// of a SharedArrayBuffer (cross-origin isolated) or as copies.
import { AtlasCore, type Isa } from '../wasm/atlas-core'
import type { DistanceJob } from './search'

let core: AtlasCore | null = null
const ctx = self as unknown as { onmessage: (ev: MessageEvent) => void; postMessage: (m: unknown, t?: Transferable[]) => void }

ctx.onmessage = async (ev: MessageEvent) => {
  const m = ev.data
  try {
    if (m.type === 'init') {
      core = AtlasCore.fromModule(m.module as WebAssembly.Module, m.isa as Isa)
      if (typeof m.isaCode === 'number') core.setIsa(m.isaCode)
      ctx.postMessage({ type: 'ok', id: m.id, value: core.isaCode })
    } else if (m.type === 'distances') {
      if (!core) throw new Error('worker not initialised')
      const j = m.job as DistanceJob
      const d = core.distances(j.q, j.c, j.s, j.minOverlap, j.scaled, j.timeScale)
      ctx.postMessage({ type: 'ok', id: m.id, value: d }, [d.buffer])
    }
  } catch (e) {
    ctx.postMessage({ type: 'error', id: m.id, message: (e as Error).message })
  }
}
