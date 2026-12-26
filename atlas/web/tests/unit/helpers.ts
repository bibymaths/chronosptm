// Test helpers: a fetcher over a snapshot folder on disk (the demo snapshot of INVENTED data, npm run snapshot).
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const SNAPSHOT = resolve(process.env.ATLAS_SNAPSHOT ?? 'public/data')
export const haveSnapshot = existsSync(join(SNAPSHOT, 'atlas.json'))

/** fetch() over a folder; `tamper` maps a path to a function that changes its bytes. */
export function folderFetcher(root: string, tamper: Record<string, (b: Uint8Array) => Uint8Array> = {}, log: string[] = []) {
  return async (url: string): Promise<Response> => {
    const path = url.replace(/^\.\/data\//, '').replace(/^data\//, '')
    log.push(path)
    const file = join(root, path)
    if (!existsSync(file)) return new Response('not found', { status: 404 })
    let b: Uint8Array = new Uint8Array(readFileSync(file))
    if (tamper[path]) b = tamper[path](b)
    return new Response(b as BodyInit, { status: 200 })
  }
}

/** A DOM of stubs, enough for mount() to run without drawing: a stub's property is a stub (kept once read, or what was
 *  set), a call or `new` gives a new stub, and a stub reads as 0 or "" where a number or a string is wanted. */
export function domStub(): any {
  const kept: any = function () {}
  return new Proxy(kept, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return (hint: string) => (hint === 'number' ? 0 : '')
      if (k === 'then') return undefined
      if (k === Symbol.iterator) return function* () {}
      if (!Object.prototype.hasOwnProperty.call(t, k)) t[k] = domStub()
      return t[k]
    },
    set(t, k, v) {
      t[k] = v
      return true
    },
    apply: () => domStub(),
    construct: () => domStub(),
  })
}
