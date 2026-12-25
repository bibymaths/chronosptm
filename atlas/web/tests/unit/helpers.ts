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
