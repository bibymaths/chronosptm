// Zen mode's layout kernel for the viewer (opts.layoutKernel, vendor/livegraph/CHANGES.md): atlas-core's force_layout
// in a worker of its own (layout.worker.ts), so a large network (about 1.2 s at 1500 nodes) never holds up the page's
// thread. The worker gets the module the page compiled and checked (atlas-core.ts atlasCore()), never bytes of its
// own. Where no worker can start, or the worker fails, the layout runs on the page (force.ts forceLayout) from then on.
// Once closed (Zen left), a layout is refused, never run on the page: the viewer that asked for it is gone.
import { atlasCore, type Isa } from '../wasm/atlas-core'
import { forceLayout, type ForceInput, type Positions } from './force'

export interface LayoutDeps {
  /** a new worker, or null where none can start */
  spawn: () => Worker | null
  /** the page's compiled module and the instruction set its kernels run on */
  core: () => Promise<{ module: WebAssembly.Module; isa: Isa; isaCode: number }>
  /** the layout on the page's thread */
  local: (input: ForceInput) => Promise<Positions>
}

export interface LayoutKernel {
  run(input: ForceInput): Promise<Positions>
  /** ends the worker: a layout pending or asked for from then on is refused ("the layout worker was closed") */
  close(): void
}

type Answer = { id: number; positions?: Positions | null; error?: string }

export function layoutKernel(deps: LayoutDeps): LayoutKernel {
  let worker: Worker | null = null
  let ready: Promise<void> | null = null
  /** the worker failed once: the page lays out from then on */
  let down = false
  let next = 0
  /** closed: no layout runs any more, in the worker or on the page */
  let closed = false
  const closedError = () => new Error('the layout worker was closed')
  let shut: (e: Error) => void = () => {}
  /** rejects when closed: a layout waiting for the worker to be ready stops waiting */
  const whenClosed = new Promise<never>((_, fail) => (shut = fail))
  whenClosed.catch(() => {})
  const waiting = new Map<number, { ok: (p: Positions | null) => void; fail: (e: Error) => void }>()
  const failAll = (e: Error) => {
    down = true
    for (const w of waiting.values()) w.fail(e)
    waiting.clear()
    worker?.terminate()
    worker = null
  }
  const ask = (m: Record<string, unknown>, transfer: Transferable[] = []) =>
    new Promise<Positions | null>((ok, fail) => {
      const id = ++next
      waiting.set(id, { ok, fail })
      worker!.postMessage({ ...m, id }, transfer)
    })
  function start(): Promise<void> | null {
    if (down) return null
    if (ready) return ready
    let w: Worker | null
    try {
      w = deps.spawn()
    } catch {
      w = null
    }
    if (!w) {
      down = true
      return null
    }
    worker = w
    w.onmessage = (ev: MessageEvent) => {
      const a = ev.data as Answer
      const one = waiting.get(a.id)
      if (!one) return
      waiting.delete(a.id)
      if (a.error !== undefined) one.fail(new Error(a.error))
      else one.ok(a.positions ?? null)
    }
    w.onerror = (ev: ErrorEvent) => {
      ev.preventDefault?.()
      failAll(new Error(`the layout worker failed: ${ev.message || 'no reason was given'}`))
    }
    ready = deps.core().then(async ({ module, isa, isaCode }) => {
      await ask({ type: 'init', module, isa, isaCode })
    })
    ready.catch((e) => failAll(e as Error))
    return ready
  }
  return {
    async run(input) {
      if (closed) throw closedError()
      const on = start()
      if (on) {
        try {
          await Promise.race([on, whenClosed])
          if (closed) throw closedError()
          const p = await ask({ type: 'layout', input })
          if (p) return p
        } catch {
          // said once by failAll; the page lays out from here on, unless closed
        }
      }
      if (closed) throw closedError()
      return deps.local(input)
    },
    close() {
      closed = true
      shut(closedError())
      for (const w of waiting.values()) w.fail(closedError())
      waiting.clear()
      worker?.terminate()
      worker = null
      down = true
    },
  }
}

/** Zen's kernel: atlas-core in layout.worker.ts, the page's atlas-core where that cannot run. */
export function zenLayout(): LayoutKernel {
  return layoutKernel({
    spawn: () => (typeof Worker === 'undefined' ? null : new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' })),
    core: async () => {
      const c = await atlasCore()
      return { module: c.core.module, isa: c.isa, isaCode: c.isaCode }
    },
    local: forceLayout,
  })
}
