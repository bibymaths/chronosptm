/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { thirdPartyLicences } from './scripts/licenses.ts'

/** dist/shell.json: the files the service worker keeps for offline use (everything but the snapshot and DuckDB). */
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
            if (rel === 'data' || rel === 'wasm/duckdb') continue
            walk(p)
          } else if (rel !== 'shell.json' && rel !== 'sw.js') files.push(rel)
        }
      }
      walk(dist)
      files.sort()
      const h = createHash('sha256')
      for (const f of files) h.update(f).update(readFileSync(join(dist, f)))
      writeFileSync(join(dist, 'shell.json'), JSON.stringify({ version: h.digest('hex').slice(0, 16), files: ['./', ...files] }, null, 1))
    },
  }
}

// base './': the site works under any path (GitHub Pages serves it at /<repo>/atlas/). The snapshot is read from
// ./data/ next to index.html (npm run snapshot -- <dir>), the wasm modules from ./wasm/ (scripts/copy-assets.mjs).
const isolate = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' }

const version = process.env.npm_package_version ?? JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
// dist/THIRD_PARTY-LICENSES.txt: the licences of everything the site ships (scripts/licenses.ts); fails the build on a
// bundled package without an allowed licence
const licences = thirdPartyLicences(fileURLToPath(new URL('.', import.meta.url)), version)

export default defineConfig({
  base: './',
  plugins: [svelte(), licences.main, shellList()],
  define: {
    __BUILD_MODE__: JSON.stringify('pages'),
    __APP_VERSION__: JSON.stringify(version),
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
