/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { thirdPartyLicences } from './scripts/licenses.ts'
import { shellManifest } from './scripts/shell.ts'

/** dist/shell.json: the files the service worker keeps for offline use (everything but the snapshot), the wasm
 *  variants apart: the worker keeps only those the page validated (scripts/shell.ts); its version is also written into
 *  dist/index.html (<meta name="atlas-version">). */
function shellList(): Plugin {
  let outDir = ''
  let write = true
  return {
    name: 'atlas-shell-list',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir.startsWith('/') ? c.build.outDir : join(c.root, c.build.outDir)
      write = c.build.write !== false
    },
    closeBundle() {
      if (!write) return // an in-memory build (tests/unit/licenses.test.ts) writes nothing
      const dist = outDir
      const files: string[] = []
      const walk = (d: string) => {
        for (const n of readdirSync(d)) {
          const p = join(d, n)
          const rel = relative(dist, p).split('\\').join('/')
          if (statSync(p).isDirectory()) {
            if (rel === 'data') continue
            walk(p)
          } else if (rel !== 'shell.json' && rel !== 'sw.js') files.push(rel)
        }
      }
      walk(dist)
      files.sort()
      const h = createHash('sha256')
      for (const f of files) h.update(f).update(readFileSync(join(dist, f)))
      const version = h.digest('hex').slice(0, 16)
      // the version in the page too, written in after the hash: the service worker answers each page from its own
      // version (public/sw.js), read from the index.html it answers the navigation with, or posted by the page
      const page = join(dist, 'index.html')
      const html = readFileSync(page, 'utf8')
      if (!html.includes('<head>')) throw new Error('dist/index.html has no <head> to write the version into')
      writeFileSync(page, html.replace('<head>', `<head>\n    <meta name="atlas-version" content="${version}" />`))
      writeFileSync(join(dist, 'shell.json'), JSON.stringify(shellManifest(files, version), null, 1))
    },
  }
}

/** sbmlsim-core's pool.mjs names its own worker by default (WORKER_URL, new URL("./worker.mjs", import.meta.url)), so
 *  Vite would emit a copy of it under assets/ that nothing runs: the site always gives the pool its own copy,
 *  wasm/sbmlsim/worker.mjs as wasm/manifest.json lists it (src/lib/engine/engine.ts). The default is left out of the
 *  build; a pool.mjs whose line differs fails the build, so a new sbmlsim-core is looked at again. */
function noDefaultWorker(): Plugin {
  const line = 'export const WORKER_URL = new URL("./worker.mjs", import.meta.url);'
  return {
    name: 'atlas-no-default-sbmlsim-worker',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!/[\\/]sbmlsim-core[\\/]pool\.mjs$/.test(id.split('?')[0])) return null
      if (!code.includes(line)) this.error(`sbmlsim-core pool.mjs no longer has the line ${line}: check vite.config.ts noDefaultWorker`)
      return { code: code.replace(line, 'export const WORKER_URL = undefined; // the atlas gives the pool its worker (vite.config.ts)'), map: null }
    },
  }
}

// base './': the site works under any path (GitHub Pages serves it at /<repo>/atlas/). The snapshot is read from
// ./data/ next to index.html (npm run snapshot -- <dir>), the wasm modules from ./wasm/ (scripts/copy-assets.mjs).
const isolate = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' }

const version = process.env.npm_package_version ?? JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
// the sha256 of the wasm/manifest.json the site ships (scripts/copy-assets.mjs writes it before vite runs): the page uses
// a manifest only if it is this one, and waits out the service worker of the version before otherwise (src/lib/wasm/load.ts)
const wasmManifest = new URL('./public/wasm/manifest.json', import.meta.url)
const wasmManifestSha256 = existsSync(wasmManifest) ? createHash('sha256').update(readFileSync(wasmManifest)).digest('hex') : null
// dist/THIRD_PARTY-LICENSES.txt: the licences of everything the site ships (scripts/licenses.ts); fails the build on a
// bundled package without an allowed licence
const licences = thirdPartyLicences(fileURLToPath(new URL('.', import.meta.url)), version)

export default defineConfig({
  base: './',
  plugins: [noDefaultWorker(), svelte(), licences.main, shellList()],
  define: {
    __BUILD_MODE__: JSON.stringify('pages'),
    __APP_VERSION__: JSON.stringify(version),
    __WASM_MANIFEST_SHA256__: JSON.stringify(wasmManifestSha256),
  },
  worker: { format: 'es', plugins: () => [licences.worker()] },
  resolve: {
    // jsPDF's optional HTML renderers are never used (vector PDF goes through svg2pdf.js)
    alias: Object.fromEntries(['html2canvas', 'dompurify', 'canvg'].map((m) => [m, new URL('./src/vendor/pkv/lib/export/empty.ts', import.meta.url).pathname])),
  },
  server: { headers: isolate },
  preview: { headers: isolate },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
  },
})
