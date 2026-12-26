// What the page asks of each service worker that takes control of it (platform/sw-register.ts keeper, main.ts): the
// shell check and the variants every time, atlas.json once, so a later controllerchange never puts an older
// snapshot's atlas.json back in the worker. A stub controller that answers every message on its port.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keeper } from '../../src/lib/platform/sw-register'

afterEach(() => vi.unstubAllGlobals())

function controlled() {
  const posted: Record<string, unknown>[] = []
  const controller = {
    postMessage: (m: Record<string, unknown>, ports?: MessagePort[]) => {
      posted.push(m)
      ports?.[0]?.postMessage({ held: 0, total: 0 })
    },
  }
  vi.stubGlobal('navigator', { serviceWorker: { controller } })
  return posted
}

describe('keeper', () => {
  it('posts atlas.json to the first worker that controls the page, and not again on a later controllerchange', async () => {
    const posted = controlled()
    const atlas = vi.fn(async () => Uint8Array.of(1, 2, 3))
    const keep = keeper(() => ['wasm/atlas/atlas-core-simd128.wasm'], atlas)
    keep()
    await vi.waitFor(() => expect(posted.some((m) => m.type === 'keep-atlas')).toBe(true))
    keep() // a new sw.js claims the page
    await new Promise((r) => setTimeout(r, 0))
    expect(posted.map((m) => m.type)).toEqual(['precache-shell', 'precache-variants', 'keep-atlas', 'precache-shell', 'precache-variants'])
    expect(atlas).toHaveBeenCalledTimes(1)
  })

  it('posts no atlas.json where a worker controlled the page from the start', async () => {
    const posted = controlled()
    const keep = keeper(() => [], null)
    keep()
    keep()
    await new Promise((r) => setTimeout(r, 0))
    expect(posted.map((m) => m.type)).toEqual(['precache-shell', 'precache-variants', 'precache-shell', 'precache-variants'])
  })
})
