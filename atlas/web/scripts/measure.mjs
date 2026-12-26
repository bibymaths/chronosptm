#!/usr/bin/env node
// Measures the built site (dist/, `npm run build`, over the snapshot it holds) in Chromium, Firefox and WebKit, each
// cross-origin isolated (COOP/COEP from the server) and plain (not isolated: no headers, ?coi=0). Every measurement is
// cold (a new browser context, no service worker), the median of --runs:
//   - Home: first-contentful-paint (where the browser reports it), the time until its heading shows, bytes fetched;
//   - a study: the time until its citation shows, bytes fetched;
//   - the Explorer of a run: the time until its first card draws the measured values, until the model has been
//     simulated in the page, and, with top 5 similar curves asked for, until their lines are drawn; bytes fetched.
// The pages are the invented demo snapshot's (--study, --run name others). Nothing is written to dist/.
//
//   node scripts/measure.mjs [--runs 5] [--browsers chromium,firefox,webkit] [--study KEY] [--run ID]
//                            [--out measurements/raw/<stamp>.json]
// WebKit needs its system libraries; PW_WEBKIT_EXECUTABLE may name a launcher script that provides them.
import { chromium, firefox, webkit } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d)
const RUNS = Number(opt('runs', '5'))
const STUDY = opt('study', 'Synthetic2026_atlas_open')
const RUN = opt('run', 'run-open-1')
const wanted = opt('browsers', 'chromium,firefox,webkit').split(',')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = resolve(opt('out', join(here, 'measurements/raw', `${stamp}.json`)))
const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null
}

function serve(port, isolate) {
  const p = spawn(process.execPath, [join(here, 'scripts/serve.mjs'), '--dir', join(here, 'dist'), '--port', String(port), '--quiet', ...(isolate ? ['--isolate'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((ok) => p.stdout.once('data', () => ok(p)))
}

/** Opens `url` cold, RUNS times, and waits for each of `marks` in turn (a function that runs in the page and returns the time once what it looks for shows, else 0):
 *  the median time of each from the navigation's start, the bytes of the snapshot (/data/) and of the rest, and FCP. */
async function open(browser, url, marks) {
  const times = Object.fromEntries(Object.keys(marks).map((k) => [k, []]))
  const fcp = []
  const data = []
  const app = []
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1360, height: 900 } })
    const page = await ctx.newPage()
    let d = 0
    let a = 0
    page.on('response', (r) => {
      const n = Number(r.headers()['content-length'] ?? 0)
      if (new URL(r.url()).pathname.includes('/data/')) d += n
      else a += n
    })
    await page.goto(url)
    for (const [name, shows] of Object.entries(marks)) times[name].push(await page.waitForFunction(shows, null, { polling: 'raf', timeout: 60_000 }).then((h) => h.jsonValue()))
    fcp.push(await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN))
    data.push(d)
    app.push(a)
    await ctx.close()
  }
  return { ...Object.fromEntries(Object.entries(times).map(([k, v]) => [`${k}_ms`, median(v)])), fcp_ms: median(fcp), data_bytes: median(data), app_bytes: median(app) }
}

// each runs in the page (the site's CSP allows no evaluated string, so each reads the clock itself)
const HOME = () => (document.querySelector('main[data-page=home] h1') ? performance.now() : 0)
const CITATION = () => (document.querySelector('[data-testid=study-citation]') ? performance.now() : 0)
const MEASURED = () => (document.querySelector('[data-testid=card] circle.meas') ? performance.now() : 0)
const SIMULATED = () => (/simulated by the atlas/.test(document.querySelector('[data-testid=engine-status]')?.textContent ?? '') ? performance.now() : 0)
const SIMILAR = () => (document.querySelector('[data-testid=card] [data-testid=sim-line]') ? performance.now() : 0)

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
      const base = `http://127.0.0.1:${port}/${mode === 'isolated' ? '' : '?coi=0'}`
      const r = { browser: name, version: browser.version(), mode }
      try {
        r.home = await open(browser, `${base}#/`, { heading: HOME })
        r.study = await open(browser, `${base}#/study/${encodeURIComponent(STUDY)}`, { citation: CITATION })
        r.explorer = await open(browser, `${base}#/model/${encodeURIComponent(RUN)}`, { measured: MEASURED, simulated: SIMULATED })
        r.similar = await open(browser, `${base}#/model/${encodeURIComponent(RUN)}?sim=5`, { lines: SIMILAR })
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
writeFileSync(out, JSON.stringify({ machine, runs: RUNS, study: STUDY, run: RUN, results }, null, 1) + '\n')

const f = (x) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toFixed(0))
console.log(`\nmachine: ${machine.cpu}, ${machine.threads} threads, ${machine.ram_gb} GB, ${machine.os}, node ${machine.node}`)
console.log('| browser | mode | Home FCP ms | Home heading ms | Home data / app B | study ms | study data / app B | Explorer measured ms | Explorer simulated ms | top 5 drawn ms | Explorer data / app B |')
console.log('|---|---|---|---|---|---|---|---|---|---|---|')
for (const r of results) {
  if (r.error) {
    console.log(`| ${r.browser} ${r.version} | ${r.mode} | error: ${r.error} |`)
    continue
  }
  console.log(`| ${r.browser} ${r.version} | ${r.mode} | ${f(r.home.fcp_ms)} | ${f(r.home.heading_ms)} | ${r.home.data_bytes} / ${r.home.app_bytes} | ${f(r.study.citation_ms)} | ${r.study.data_bytes} / ${r.study.app_bytes} | ${f(r.explorer.measured_ms)} | ${f(r.explorer.simulated_ms)} | ${f(r.similar.lines_ms)} | ${r.explorer.data_bytes} / ${r.explorer.app_bytes} |`)
}
console.log(`\nraw: ${out}`)
if (results.some((r) => r.error)) process.exitCode = 1
