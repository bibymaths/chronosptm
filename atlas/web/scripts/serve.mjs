#!/usr/bin/env node
// A small static server for dist/ (npm run preview) and the Playwright tests. Bound to 127.0.0.1 only.
//   node scripts/serve.mjs [--dir dist] [--port 4173] [--isolate]
// --isolate sends COOP: same-origin and COEP: require-corp (and CORP: same-origin), so the page is cross-origin
// isolated without the service worker; without it the page is not isolated until the service worker adds them.
import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : dflt
}
const root = resolve(opt('dir', 'dist'))
const port = Number(opt('port', '4173'))
const isolate = args.includes('--isolate')
const quiet = args.includes('--quiet')

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.toml': 'text/plain; charset=utf-8', '.cff': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.parquet': 'application/vnd.apache.parquet', '.f32': 'application/octet-stream', '.i32': 'application/octet-stream',
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  let path
  try {
    path = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400).end('bad path')
    return
  }
  const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path))
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end('forbidden')
    return
  }
  let st
  try {
    st = statSync(file)
  } catch {
    st = null
  }
  if (!st || !st.isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
    if (!quiet) console.log(404, path)
    return
  }
  const h = { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }
  if (isolate) Object.assign(h, { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' })
  if (path === '/sw.js') h['service-worker-allowed'] = '/'
  res.writeHead(200, h)
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
})
server.listen(port, '127.0.0.1', () => console.log(`serving ${root} at http://127.0.0.1:${port}/ ${isolate ? '(COOP/COEP sent)' : '(no COOP/COEP headers)'}`))
