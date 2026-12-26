// Zen mode's layout worker (layout.ts): atlas-core's force_layout (force.ts) off the page's thread. Messages:
// {id, type: 'init', module, isa, isaCode} once, with the module the page compiled from checked bytes (only the page
// compiles: atlas-core.ts AtlasCore.fromModule); then {id, type: 'layout', input} for each layout. Each is answered
// {id, positions} (null for init), or {id, error} in words.
import { AtlasCore, type Isa } from '../wasm/atlas-core'
import { forceLayoutWith, type ForceInput } from './force'

const ctx = self as unknown as { onmessage: (ev: MessageEvent) => void; postMessage: (m: unknown, t?: Transferable[]) => void }
let core: AtlasCore | null = null

ctx.onmessage = (ev: MessageEvent) => {
  const m = ev.data as { id: number; type: 'init' | 'layout'; module?: WebAssembly.Module; isa?: Isa; isaCode?: number; input?: ForceInput }
  try {
    if (m.type === 'init') {
      core = AtlasCore.fromModule(m.module!, m.isa!)
      if (typeof m.isaCode === 'number') core.setIsa(m.isaCode)
      ctx.postMessage({ id: m.id, positions: null })
      return
    }
    if (!core) throw new Error('the layout worker was not given the module')
    const p = forceLayoutWith(core, m.input!)
    ctx.postMessage({ id: m.id, positions: p }, [p.x.buffer, p.y.buffer, p.z.buffer])
  } catch (e) {
    ctx.postMessage({ id: m.id, error: (e as Error).message })
  }
}
