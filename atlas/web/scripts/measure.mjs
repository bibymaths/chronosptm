#!/usr/bin/env node
// Measures the built site (dist/, `npm run build`) in Chromium, Firefox and WebKit, each cross-origin isolated
// (COOP/COEP from the server) and plain (not isolated: no headers, ?coi=0):
//   - first paint: first-contentful-paint (where the browser reports it) and the time until the home heading shows;
//   - the site page: bytes fetched and time until its first measured plot shows (cold, a new browser context);
//   - similarity over 100,000 invented curves: "compare with every curve" in the page (the engine's own timing),
//     cold (engine start included) and warm, and whether the result equals atlas-build's precomputed top-k;
//   - the posterior update: time from moving the ℓ slider to the redrawn legend (two animation frames later).
// Invented data only: the 100k curves are made here (seeded) and precomputed with atlas-build into --work; the page
// gets them through page.route with a synthetic atlas.json (sha256 computed here). Nothing is written to dist/.
//
//   node scripts/measure.mjs [--work DIR] [--curves 100000] [--runs 5] [--browsers chromium,firefox,webkit]
//                            [--atlas-build PATH] [--out measurements/raw/<stamp>.json]
// WebKit needs its system libraries; PW_WEBKIT_EXECUTABLE may name a launcher script that provides them.
import { chromium, firefox, webkit } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const repo = resolve(here, '../..')
const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d)
const N = Number(opt('curves', '100000'))
const RUNS = Number(opt('runs', '5'))
const work = resolve(opt('work', join(tmpdir(), `atlas-measure-${N}`)))
const atlasBuild = opt('atlas-build', join(repo, 'target/release/atlas-build'))
const wanted = opt('browsers', 'chromium,firefox,webkit').split(',')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = resolve(opt('out', join(here, 'measurements/raw', `${stamp}.json`)))
const sha = (b) => createHash('sha256').update(b).digest('hex')
const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null
}

// ---------------------------------------------------------------- 100k invented curves, precomputed by atlas-build
function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function makeBig() {
  const dir = join(work, 'similarity')
  if (existsSync(join(dir, 'index.json')) && JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')).curves.id.length === N) return
  mkdirSync(dir, { recursive: true })
  const r = rng(20261225)
  const times = [0, 5, 10, 15, 30, 45, 60, 90, 120]
  const curves = []
  for (let i = 0; i < N; i++) {
    let v = 0
    const values = times.map((_, j) => (j === 0 ? 0 : (v += (r() - 0.45) * 0.8)))
    curves.push({ id: `measured|Invented100k|INV${String(i).padStart(6, '0')}|ptm_site||r1`, kind: 'measured', value_type: 'log2_fc', study_key: 'Invented100k', entity_id: `INV${String(i).padStart(6, '0')}`, condition: null, replicate: 'r1', source: 'export', noise: null, times_min: times, values })
  }
  writeFileSync(join(dir, 'input.json'), JSON.stringify({ format: 'chronosptm-atlas-similarity-input/1', curves }))
  console.log(`precomputing ${N} invented curves with ${atlasBuild}…`)
  execFileSync(atlasBuild, ['precompute', work], { stdio: 'inherit' })
}

// ---------------------------------------------------------------- servers
function serve(port, isolate) {
  const p = spawn(process.execPath, [join(here, 'scripts/serve.mjs'), '--dir', join(here, 'dist'), '--port', String(port), '--quiet', ...(isolate ? ['--isolate'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((ok) => p.stdout.once('data', () => ok(p)))
}

// ---------------------------------------------------------------- the measurements
async function firstPaint(browser, base, query) {
  const fcp = []
  const heading = []
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' })
    const page = await ctx.newPage()
    await page.goto(`${base}/${query}#/`)
    heading.push(await page.waitForFunction(() => (document.querySelector('main h1')?.textContent === 'chronosptm atlas' ? performance.now() : 0), null, { polling: 'raf' }).then((h) => h.jsonValue()))
    fcp.push(await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN))
    await ctx.close()
  }
  return { fcp_ms: median(fcp), heading_ms: median(heading) }
}

async function sitePage(browser, base, query) {
  const times = []
  const data = []
  const app = []
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' })
    const page = await ctx.newPage()
    let d = 0
    let a = 0
    page.on('response', (r) => {
      const n = Number(r.headers()['content-length'] ?? 0)
      if (new URL(r.url()).pathname.includes('/data/')) d += n
      else a += n
    })
    await page.goto(`${base}/${query}#/site/P10001-S-5-phospho`)
    times.push(await page.waitForFunction(() => ([...document.querySelectorAll('main h3')].some((h) => h.textContent?.startsWith('Measured,')) && document.querySelector('main svg') ? performance.now() : 0), null, { polling: 'raf', timeout: 60000 }).then((h) => h.jsonValue()))
    data.push(d)
    app.push(a)
    await ctx.close()
  }
  return { time_ms: median(times), data_bytes: median(data), app_bytes: median(app) }
}

async function similarity(browser, base, query, files) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  for (const [path, body] of files) await page.route(`**/data/${path}`, (r) => r.fulfill({ body, contentType: path.endsWith('.json') ? 'application/json' : 'application/octet-stream' }))
  const id = encodeURIComponent(`measured|Invented100k|INV000000|ptm_site||r1`)
  const t0 = Date.now()
  await page.goto(`${base}/${query}#/similar/${id}`)
  await page.getByTestId('compare-all').waitFor({ timeout: 180000 })
  const load_ms = Date.now() - t0
  const runs = []
  let equal = null
  let engine = null
  for (let i = 0; i < 4; i++) {
    const w0 = Date.now()
    await page.getByTestId('compare-all').click()
    await page.waitForFunction((n) => {
      const r = document.querySelector('[data-testid=compare-result]')
      if (document.querySelector('main [role=alert]')) return true
      return Number(r?.getAttribute('data-run')) === n && document.querySelector('[data-testid=compare-all]')?.textContent === 'Compare with every curve'
    }, i + 1, { timeout: 600000, polling: 20 })
    const alert = await page.locator('main [role=alert]').first().textContent({ timeout: 100 }).catch(() => null)
    if (alert) throw new Error(`similarity: ${alert}`)
    const text = await page.getByTestId('compare-result').innerText()
    const m = /(\d+) curves compared in ([\d.]+) ms/.exec(text)
    runs.push({ compared: Number(m?.[1]), engine_ms: Number(m?.[2]), wall_ms: Date.now() - w0 })
    equal = /Equal to the precomputed list, bit for bit/.test(text)
    engine = (await page.locator('text=/^Engine:/').first().innerText().catch(() => '')).replace(/\s+/g, ' ')
  }
  await ctx.close()
  return { load_and_verify_ms: load_ms, cold: runs[0], warm_engine_ms: median(runs.slice(1).map((r) => r.engine_ms)), warm_wall_ms: median(runs.slice(1).map((r) => r.wall_ms)), compared: runs[0].compared, equal_precomputed: equal, engine }
}

async function posterior(browser, base, query) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  await page.goto(`${base}/${query}#/source/Synthetic2026_atlas_open-ptmcurve`)
  await page.getByText(/^Module: ptmcurve v0\.6\.0 posterior/).waitFor({ timeout: 60000 })
  const module = (await page.getByText(/^Module: ptmcurve/).innerText()).replace(/\.$/, '')
  // time from the slider's input event to the first animation frame after the legend names the new ℓ (the frame that
  // shows it has then been painted)
  const times = await page.evaluate(async () => {
    const input = document.querySelector('[data-testid=ell]')
    const main = document.querySelector('main')
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const out = []
    for (const v of [200, 300, 400, 600, 700, 800, 250, 350, 650, 750, 150, 850]) {
      await frame()
      const t0 = performance.now()
      input.value = String(v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      for (let n = 0; n < 600; n++) {
        const ell = /ℓ = (\S+)/.exec(document.querySelector('[data-testid=ell-value]')?.textContent ?? '')?.[1]
        if (ell && main.textContent.includes(`recomputed in the browser at ℓ = ${ell}`)) break
        await frame()
      }
      await frame()
      out.push(performance.now() - t0)
    }
    return out
  })
  await ctx.close()
  return { update_ms_median: median(times), update_ms_max: Math.max(...times), n: times.length, module }
}

// ---------------------------------------------------------------- main
makeBig()
const atlasJson = JSON.parse(readFileSync(join(here, 'dist/data/atlas.json'), 'utf8'))
const big = new Map()
const index = JSON.parse(readFileSync(join(work, 'similarity/index.json'), 'utf8'))
for (const f of ['similarity/index.json', ...index.files.map((f) => f.path)]) big.set(f, readFileSync(join(work, f)))
const files = atlasJson.files.filter((f) => !f.path.startsWith('similarity/'))
for (const [path, body] of big) files.push({ path, bytes: body.length, sha256: sha(body), kind: 'similarity (resampled for comparison)' })
big.set('atlas.json', Buffer.from(JSON.stringify({ ...atlasJson, files, similarity: { ...atlasJson.similarity, pools: index.pools } })))

const browsers = { chromium, firefox, webkit }
const machine = { cpu: cpus()[0]?.model, threads: cpus().length, ram_gb: Math.round(totalmem() / 2 ** 30), node: process.version, os: execFileSync('uname', ['-sr']).toString().trim() }
const results = []
const ports = { isolated: 4410, plain: 4411 }
const servers = [await serve(ports.isolated, true), await serve(ports.plain, false)]
try {
  for (const name of wanted) {
    const launch = name === 'webkit' && process.env.PW_WEBKIT_EXECUTABLE ? { executablePath: process.env.PW_WEBKIT_EXECUTABLE } : {}
    const browser = await browsers[name].launch(launch)
    for (const [mode, port] of Object.entries(ports)) {
      const base = `http://127.0.0.1:${port}`
      const query = mode === 'isolated' ? '' : '?coi=0'
      const r = { browser: name, version: browser.version(), mode }
      try {
        r.first_paint = await firstPaint(browser, base, query)
        r.site_page = await sitePage(browser, base, query)
        r.similarity = await similarity(browser, base, query, big)
        r.posterior = await posterior(browser, base, query)
      } catch (e) {
        r.error = e.message.split('\n')[0]
      }
      results.push(r)
      console.log(JSON.stringify(r))
    }
    await browser.close()
  }
} finally {
  for (const s of servers) s.kill()
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify({ machine, curves: N, runs: RUNS, results }, null, 1) + '\n')

const f = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toFixed(d))
console.log(`\nmachine: ${machine.cpu}, ${machine.threads} threads, ${machine.ram_gb} GB, ${machine.os}, node ${machine.node}`)
console.log(`| browser | mode | FCP ms | home heading ms | site page ms | site data B | site app B | sim ${N / 1000}k load+verify ms | sim cold ms (wall) | sim warm ms (wall) | = precomputed | posterior update ms (median / max) |`)
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|')
for (const r of results) {
  if (r.error) {
    console.log(`| ${r.browser} ${r.version} | ${r.mode} | error: ${r.error} |`)
    continue
  }
  console.log(`| ${r.browser} ${r.version} | ${r.mode} | ${f(r.first_paint.fcp_ms)} | ${f(r.first_paint.heading_ms)} | ${f(r.site_page.time_ms)} | ${r.site_page.data_bytes} | ${r.site_page.app_bytes} | ${f(r.similarity.load_and_verify_ms)} | ${f(r.similarity.cold.engine_ms)} (${f(r.similarity.cold.wall_ms)}) | ${f(r.similarity.warm_engine_ms)} (${f(r.similarity.warm_wall_ms)}) | ${r.similarity.equal_precomputed ? 'yes' : 'NO'} | ${f(r.posterior.update_ms_median, 1)} / ${f(r.posterior.update_ms_max, 1)} |`)
}
console.log(`\nraw: ${out}`)
