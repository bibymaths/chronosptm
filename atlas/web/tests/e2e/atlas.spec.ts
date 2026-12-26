// The built site over the demo snapshot (invented data): its three pages (Home, a study, a model), the old links that
// still land, the link crawl, non-public names, a tampered file, offline use, accessibility, a narrow window, the
// sbmlsim-core engine in the Explorer. The Explorer's own tests are in model.spec.ts (its export among them), the
// Study page's in study.spec.ts.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, settled, settledWithoutExpect, clean, oneScroller } from './fixtures'

export const ROUTES: Record<string, string> = {
  home: '/',
  // an old link (the archived release's): Home, with the line that says where the page went
  'home (after an old link)': '/files',
  study: '/study/Synthetic2026_atlas_open',
  'study (citation)': '/study/Synthetic2026_atlas_second',
  model: '/model/run-open-1',
  // the band open (the curves' cards then scroll) with the change points shown
  'model (band open, change points)': '/model/run-open-1?net=open&cp=1',
}
/** Links to the pages the site had before its three (the Zenodo release and the docs carry them). */
const QUERY = encodeURIComponent('measured|Synthetic2026_atlas_open|P10001-S-5-phospho|ptm_site||r1')
const OLD = {
  run: '/run/run-open-2',
  protein: '/protein/P10002',
  site: '/site/P10001-T-9-phospho',
  tf: '/tf/T10001',
  // a TF of the network that no model has
  networkTf: '/tf/Z9ZZT1',
  kinase: '/kinase/K10001',
  // a kinase of the network that no model has
  networkKinase: '/kinase/Z9ZZK6',
  about: '/about',
  files: '/files',
  sql: '/sql',
  network: '/network/Z9ZZK6?hops=2',
  source: '/source/Synthetic2026_atlas_open-ptmcurve',
  similar: `/similar/${QUERY}`,
  unknown: '/no-such-page',
}
const MOVED = 'That page moved into the Explorer.'
/** Home's heading (v3) */
const HOME = 'Public PTM time courses, and the models fitted to them'
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash)

// The invented-data banner: one line, its whole sentence under ⓘ; dismissed, it stays away for the session (another page,
// a reload) and the top bar's chip stays.
test('the invented-data banner is one line, dismissed for the session; the chip stays', async ({ page, go }) => {
  await go(ROUTES.home)
  const banner = page.getByTestId('invented')
  await expect(banner).toContainText('Invented data. Nothing in snapshot')
  await expect(page.getByTestId('invented-info-words')).toContainText('None is a measurement, a study or a model run.')
  expect(await banner.evaluate((e) => e.getBoundingClientRect().height)).toBeLessThanOrEqual(40)
  await page.getByTestId('invented-dismiss').click()
  await expect(banner).toHaveCount(0)
  await page.goto(page.url().replace(/#.*$/, `#${ROUTES.model}`))
  await expect(page.getByTestId('invented-chip')).toBeVisible()
  await expect(page.getByTestId('invented')).toHaveCount(0)
})

test.describe('every page type', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name} renders`, async ({ page, go }) => {
      await go(route)
      await clean(page)
      // the demo snapshot is invented (atlas.json invented): every page says so
      await expect(page.getByTestId('invented')).toContainText('Invented data.')
      await expect(page.getByTestId('invented-chip')).toHaveText('invented data')
      // the top bar: the atlas name and search (one theme, so no toggle); no sidebar of pages
      const top = page.locator('header.top')
      await expect(top.locator('a, button, input')).toHaveCount(2)
      await expect(top.getByRole('link', { name: 'chronosptm atlas' })).toHaveAttribute('href', '#/')
      await expect(top.getByTestId('open-palette')).toBeVisible()
      await expect(top.getByRole('button', { name: /theme/ })).toHaveCount(0)
      await expect(page.locator('nav#side-nav, nav[aria-label=Site]')).toHaveCount(0)
      await oneScroller(page)
    })
  }
  test('the study with a citation shows it, the other says none was given', async ({ page, go }) => {
    await go(ROUTES['study (citation)'])
    await expect(page.getByTestId('study-citation')).toContainText('Invented, A. & Madeup, B.')
    await go(ROUTES.study)
    await expect(page.getByTestId('study-citation')).toContainText('no citation was given')
  })
})

// Old links keep working (Review focus 2): a run's opens its model; a protein's, a site's, a TF's or a kinase's opens the
// Explorer of the entity's best model (the study's best by distance to measured), at that entity; every other lands on
// Home with one line that says where the page went. The old link is replaced: it is not a page to go back to.
test.describe('old links', () => {
  test('an archived #/protein link opens the Explorer at that entity', async ({ page, go }) => {
    await go(OLD.protein)
    await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10002')
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
    await expect(page.getByTestId('notice')).toHaveCount(0)
    await expect(page.getByTestId('moved')).toHaveCount(0)
    await clean(page)
    // a site's: its gene, at the site
    await go(OLD.site)
    await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10001-T-9-phospho')
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP1')
    await expect(page.getByTestId('notice')).toHaveCount(0)
    // a run's: its model
    await go(OLD.run)
    await expect.poll(() => hash(page)).toBe('#/model/run-open-2')
    await expect(page.locator('main h1')).toHaveText('run-open-2')
    await clean(page)
    // back goes to the page before, as it landed (the site's link was replaced by where it went)
    await page.goBack()
    await settled(page)
    expect(hash(page)).toBe('#/model/run-open-1?entity=P10001-T-9-phospho')
  })

  test('an archived #/tf link opens the Explorer at the model’s TF', async ({ page, go }) => {
    await go(OLD.tf)
    await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=T10001')
    // the model's TF gene, chosen (the first entity, shown when none is asked for, is GENEP1, which is not a TF)
    await expect(page.getByTestId('entity-strip')).toContainText('gene (and a TF)')
    await expect(page.getByTestId('notice')).toHaveCount(0)
    await expect(page.getByTestId('moved')).toHaveCount(0)
    await clean(page)
  })

  test('an archived #/kinase link opens the Explorer at that kinase', async ({ page, go }) => {
    await go(OLD.kinase)
    await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=K10001')
    await expect(page.getByTestId('entity-name')).toHaveText('K10001')
    await expect(page.getByTestId('card').locator('h3')).toHaveText(['Kinase activity'])
    await expect(page.getByTestId('notice')).toHaveCount(0)
    await expect(page.getByTestId('moved')).toHaveCount(0)
    await clean(page)
  })

  test('every other old link lands on Home and says where the page went, once', async ({ page, go }) => {
    const cases: [string, string][] = [
      [OLD.about, "That page moved into Home's Data sources."],
      ...[OLD.files, OLD.sql, OLD.network, OLD.source, OLD.similar, OLD.unknown].map((r): [string, string] => [r, MOVED]),
      // a TF and a kinase no model fits
      [OLD.networkTf, 'That page moved into the Explorer, which has nothing to open for Z9ZZT1: no model of this snapshot fits it.'],
      [OLD.networkKinase, 'That page moved into the Explorer, which has nothing to open for Z9ZZK6: no model of this snapshot fits it.'],
    ]
    for (const [route, words] of cases) {
      await go(route)
      await expect.poll(() => hash(page), route).toBe('#/')
      await expect(page.locator('main h1'), route).toHaveText(HOME)
      await expect(page.getByTestId('moved-text'), route).toHaveText(words)
      await clean(page)
    }
    // dismissed, it goes
    await page.getByTestId('moved').getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByTestId('moved')).toHaveCount(0)
    // shown once: a page later, Home is without it
    await go(OLD.sql)
    await expect(page.getByTestId('moved')).toBeVisible()
    await page.evaluate((h) => (location.hash = h), `#${ROUTES.study}`)
    await settled(page)
    await expect(page.getByTestId('moved')).toHaveCount(0)
    await page.evaluate(() => (location.hash = '#/'))
    await settled(page)
    await expect(page.getByTestId('moved')).toHaveCount(0)
  })
})

// Below 1024 px the page keeps its 1024 px layout and scrolls sideways; one line at the top says so.
test('a narrow window scrolls and says so', async ({ page, go }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  for (const route of [ROUTES.home, ROUTES.model]) {
    await go(route)
    const line = page.getByTestId('narrow')
    await expect(line, route).toHaveText('Made for screens 1024 px and wider.')
    // at the top, above the top bar
    const at = (await line.boundingBox())!
    const top = (await page.locator('header.top').boundingBox())!
    expect(at.y, route).toBeLessThanOrEqual(1)
    expect(top.y, route).toBeGreaterThanOrEqual(at.y + at.height - 1)
    // the 1024 px layout, scrolled sideways inside the window (the document itself scrolls neither way)
    expect(top.width, route).toBeGreaterThanOrEqual(1024)
    const sideways = await page.getByTestId('shell').evaluate((e) => {
      e.scrollLeft = 10_000
      const r = { left: e.scrollLeft, over: e.scrollWidth - e.clientWidth }
      e.scrollLeft = 0
      return r
    })
    expect(sideways.over, route).toBeGreaterThanOrEqual(1024 - 900)
    expect(sideways.left, route).toBe(sideways.over)
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - document.scrollingElement!.clientWidth), route).toBeLessThanOrEqual(1)
    await oneScroller(page)
  }
  // from 1024 px on: no line, and nothing to scroll sideways
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(page.getByTestId('narrow')).toHaveCount(0)
  expect(await page.getByTestId('shell').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
})

test('on a server without COOP/COEP the service worker isolates the page on the first visit', async ({ page }, info) => {
  test.skip(info.project.metadata.mode !== 'plain', 'only the plain server sends no COOP/COEP')
  await page.goto('/#/')   // no ?coi=0: the worker adds the headers, as on GitHub Pages
  // the page reloads itself once the worker controls it; an evaluate that meets the reload counts as not yet
  await expect.poll(() => page.evaluate(() => window.crossOriginIsolated).catch(() => false), { timeout: 60_000 }).toBe(true)
  await settled(page)
  // limited mode may still name what else a browser lacks (Playwright's WebKit has no OPFS), never isolation
  expect((await page.getByTestId('limited').allTextContents()).join(' ')).not.toContain('cross-origin isolation')
  // and Home's Data sources says so
  await page.getByTestId('data-sources-open').click()
  await expect(page.getByTestId('data-sources').getByTestId('coi')).toHaveText('yes')
})

test('isolation matches the project, and Home’s Data sources says which', async ({ page, go }, info) => {
  await go('/')
  const isolated = info.project.metadata.mode === 'isolated'
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(isolated)
  await page.getByTestId('data-sources-open').click()
  await expect(page.getByTestId('data-sources').getByTestId('coi')).toHaveText(isolated ? 'yes' : 'no')
})

// From Home, each study and each model: every internal link lands on one of the three pages (an old link through its
// redirect), the links reach every study, every run's model and the Explorer at a study's entity, and no page shows a
// non-public name.
test('internal links all resolve (crawl)', async ({ page, go }) => {
  test.setTimeout(600_000)
  const seen = new Set<string>()
  const landed = new Set<string>()
  const queue = [...new Set(Object.values(ROUTES))]
  const withheld = nonPublicNames()
  while (queue.length && seen.size < 90) {
    const route = queue.shift()!
    if (seen.has(route)) continue
    seen.add(route)
    await go(route)
    expect(hash(page), `page ${route}`).toMatch(/^#\/((study|model)\/[^?]+(\?.*)?)?$/)
    landed.add(hash(page).split('?')[0])
    await clean(page)
    await oneScroller(page)
    const text = await page.locator('body').innerText()
    for (const s of withheld) expect(text.includes(s), `non-public name ${s} on ${route}`).toBe(false)
    const hrefs = await page.locator('a[href^="#/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.slice(1)))
    for (const h of hrefs) if (!seen.has(h) && !queue.includes(h)) queue.push(h)
  }
  // Home links every study; a study links each of its models ("Explore the model") and opens the Explorer at each
  // entity it measured that a model of it fits
  const studies = (JSON.parse(readFileSync('dist/data/atlas.json', 'utf8')) as { licences: { scope: string; key: string }[] }).licences.filter((l) => l.scope === 'study')
  expect(studies.length).toBeGreaterThan(1)
  for (const s of studies) expect([...landed], s.key).toContain(`#/study/${s.key}`)
  const runs = (JSON.parse(readFileSync('dist/data/runs/runs.json', 'utf8')) as { runs: { run_id: string }[] }).runs
  for (const r of runs) expect([...landed], r.run_id).toContain(`#/model/${r.run_id}`)
  expect([...seen].filter((r) => /^\/model\/[^?]+\?entity=/.test(r)).length, 'the Explorer at a study’s entity').toBeGreaterThan(3)
})

// Every file atlas.json lists is served as listed: HTTP 200, its size and its sha256 (what the Files page's links once
// checked, for the whole snapshot)
test('every file atlas.json lists downloads, as listed', async ({ request }) => {
  const listed = (JSON.parse(readFileSync('dist/data/atlas.json', 'utf8')) as { files: { path: string; bytes: number; sha256: string }[] }).files
  expect(listed.length).toBeGreaterThan(80)
  for (const f of listed) {
    const res = await request.get(`/data/${f.path.split('/').map(encodeURIComponent).join('/')}`)
    expect(res.status(), f.path).toBe(200)
    const body = await res.body()
    expect(body.byteLength, f.path).toBe(f.bytes)
    expect(createHash('sha256').update(body).digest('hex'), f.path).toBe(f.sha256)
  }
})

test('every file link of a study downloads', async ({ page, go, request }) => {
  await go(ROUTES.study)
  // (scoped by CSS, not getByRole('region', { name }): in Firefox under the test runner, that role locator, run after an
  // `expect` on the page, crashed its content process in 22 of 100 runs of this test; scoped by CSS, in 0 of 50. The
  // role locator without an earlier `expect`, the page left alone, or a role locator without a name: 0 of 24 each)
  const hrefs = await page.locator('[role=region][aria-label="Files of this study"] a').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))
  expect(hrefs.length).toBeGreaterThan(30)
  for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200)
})

test('the third-party licences are served, and linked from every page footer', async ({ page, go, request }) => {
  const link = () => page.getByTestId('site-footer').getByRole('link', { name: 'Third-party licences' })
  await go('/')
  const foot = await link().evaluate((a) => (a as HTMLAnchorElement).href)
  expect(new URL(foot).pathname).toMatch(/\/THIRD_PARTY-LICENSES\.txt$/)
  const res = await request.get(foot)
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toMatch(/^text\/plain/)
  const text = await res.text()
  for (const s of ['1. The chronosptm atlas site', 'phoskintime-vis v0.6.0', 'alignwave v0.1.0', 'ptmcurve v0.6.0', 'Copyright (c) 2021 Guido Zuidhof', 'SIL OPEN FONT LICENSE Version 1.1', '4. npm packages bundled into the site', 'svelte@5.59.2', 'svelteplot@0.14.2', 'hyparquet@1.33.2', 'fzstd@0.1.1', '# Copied and adapted files', 'see Data sources on Home']) expect(text, s).toContain(s)
  expect(text).not.toContain('About page')
  // the change-point code atlas-core adapts from PhosKinTime's cpdust, with its whole BSD-3-Clause notice
  expect(text).toContain('adapted from PhosKinTime v0.8.0, rust/cpdust/src/lib.rs')
  expect(text).toContain(readFileSync('../LICENSES/phoskintime.txt', 'utf8').replace(/[ \t]+$/gm, '').replace(/\s+$/, ''))
  await go(ROUTES.study)
  await expect(link()).toHaveAttribute('href', './THIRD_PARTY-LICENSES.txt')
})

// DuckDB-WASM and the SQL page are gone: the site ships none of DuckDB's files, so its licences name none of them
test('the licence page lists no DuckDB', async ({ request }) => {
  const res = await request.get('/THIRD_PARTY-LICENSES.txt')
  expect(res.status()).toBe(200)
  expect(await res.text()).not.toMatch(/duckdb/i)
  const manifest = (await (await request.get('/wasm/manifest.json')).json()) as { modules: Record<string, unknown> }
  expect(Object.keys(manifest.modules).filter((k) => /duckdb/i.test(k))).toEqual([])
  expect(existsSync('dist/wasm/duckdb'), 'dist/wasm/duckdb').toBe(false)
})

function nonPublicNames(): string[] {
  const p = process.env.ATLAS_NON_PUBLIC_NAMES
  if (!p || !existsSync(p)) throw new Error('set ATLAS_NON_PUBLIC_NAMES to the demo snapshot’s non_public_names.json (atlas/tests/invented.py writes it)')
  return JSON.parse(readFileSync(p, 'utf8')) as string[]
}

test('no non-public name in dist/', async ({ browserName }, info) => {
  void browserName
  test.skip(info.project.name !== 'chromium-isolated', 'a file scan: once is enough')
  const names = nonPublicNames().map((s) => Buffer.from(s))
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
  const hits: string[] = []
  for (const f of walk('dist')) {
    const b = readFileSync(f)
    for (const n of names) if (b.includes(n)) hits.push(`${f}: ${n}`)
  }
  expect(hits).toEqual([])
})

test.describe('a tampered file', () => {
  test.use({ serviceWorkers: 'block' })
  test('is refused, and nothing from it is shown', async ({ page }, info) => {
    await page.route('**/data/export/measurements.parquet', async (route) => {
      const res = await route.fetch()
      const body = Buffer.from(await res.body())
      body[body.length >> 1] ^= 0xff
      await route.fulfill({ response: res, body })
    })
    // a site's old link: it lands on the Explorer, which reads the site's measured values from that file
    await page.goto(`/${String(info.project.metadata.query ?? '')}#${OLD.site}`)
    await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10001-T-9-phospho')
    await expect(page.getByTestId('refused')).toContainText('export/measurements.parquet')
    await expect(page.locator('main [data-testid=failed]')).toBeVisible()
    await expect(page.getByTestId('card')).toHaveCount(0)
  })
})

test('works offline after the first load', async ({ page, go, context }) => {
  const measured = () => expect(page.getByTestId('card').first().getByTestId('legend-full')).toContainText('measured')
  await go('/')
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30_000 })
  await go(ROUTES.study)
  await go(OLD.site)
  await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10001-T-9-phospho')
  await measured()
  await page.waitForTimeout(1500)
  await context.setOffline(true)
  await page.reload()
  await settled(page)
  await clean(page)
  await measured()
  await go(ROUTES.study)
  await expect(page.getByTestId('study-citation')).toBeVisible()
  await clean(page)
  // an old link still lands, offline
  await go(OLD.site)
  await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10001-T-9-phospho')
  await measured()
  await clean(page)
  await context.setOffline(false)
})

// Firefox 159 under the test runner: once a Playwright `expect` assertion has run on a page, its content process often
// exits on SIGSEGV during axe's evaluate ("process N exited on signal 11", "Page crashed"; 5 of 16 pages here). With
// locator.waitFor and waitForFunction instead, 48 of 48 passed. So these tests open their page without `expect`.
test.describe('accessibility (axe)', () => {
  for (const scheme of ['light', 'dark'] as const)
    for (const [name, route] of Object.entries(ROUTES)) {
      test(`${name} (${scheme})`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto(`/${String(info.project.metadata.query ?? '')}#${route}`)
        await settledWithoutExpect(page)
        await page.locator(`html[data-theme=dark]`).waitFor()
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
        expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
      })
    }
})

test('one theme, Muted Pastels on dark grey, whatever the system’s scheme or a choice stored before', async ({ page, go }) => {
  const theme = page.locator('html')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.addInitScript(() => localStorage.setItem('pkv.theme', 'light'))
    await go('/')
    await expect(theme).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(44, 44, 44)')   // #2C2C2C
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(228, 228, 228)')   // #E4E4E4
  }
})

// The run's model files offered to the external viewers (moved here with #/run/<id>, which lands on the Explorer).
test('the Explorer offers its model files to the external viewers, disabled off the published site', async ({ page, go }) => {
  await go(OLD.run)
  await expect.poll(() => hash(page)).toBe('#/model/run-open-2')
  const why = 'Opens on the published site; sbml4humans and petab.de fetch the file from there'
  await expect(page.locator('#explore-viewers-why')).toHaveText(why)
  for (const [id, label, name] of [['sbml4humans', 'Fitted SBML in sbml4humans', 'sbml4humans'], ['petab', 'PEtab problem in petab.de', 'petab.de']]) {
    const button = page.getByTestId(`open-${id}`)
    await expect(button).toHaveText(name)
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('title', `${label}: ${why}`)
    await expect(button).toHaveAttribute('aria-describedby', 'explore-viewers-why')
  }
})

// The Explorer's engine (src/lib/engine/engine.ts) runs sbmlsim-core's pool on the site's own copy of its worker and
// modules: each as wasm/manifest.json lists it, and the page simulates a run's model with them.
test('the site serves sbmlsim-core’s worker and modules as wasm/manifest.json lists them, and the Explorer simulates a run’s model with them', async ({ page, go }) => {
  await go(ROUTES.home)
  const listed = await page.evaluate(async () => {
    const hex = async (b: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('')
    const manifest = await (await fetch('wasm/manifest.json')).json()
    const out: Record<string, boolean> = {}
    for (const [key, e] of Object.entries(manifest.modules as Record<string, { path?: string; sha256?: string }>))
      if (key.startsWith('sbmlsim/')) out[key] = (await hex(await (await fetch(e.path!)).arrayBuffer())) === e.sha256
    return out
  })
  const files = ['engine.wasm', 'mathlib.wasm', 'worker.mjs', 'loader.mjs', 'calls.mjs', 'stepper.mjs', 'compile.mjs']
  expect(listed).toEqual(Object.fromEntries(files.map((f) => [`sbmlsim/${f}`, true])))
  // and no second copy of the worker: the build leaves out the one sbmlsim-core's pool.mjs names by default
  const shell = await page.evaluate(async () => (await (await fetch('shell.json')).json()).files as string[])
  expect(shell.filter((f) => /^assets\/worker-.*\.mjs$/.test(f))).toEqual([])
  // the kinase's activity has no stored trajectory: its as-fitted curve is the engine's simulation of the fitted model
  await go('/model/run-open-1?entity=K10001')
  const label = 'simulated by the atlas (sbmlsim-core 0.106.0)'
  await expect(page.getByTestId('engine-status')).toContainText(label)
  const card = page.getByTestId('card')
  await expect(card.locator('h3')).toHaveText(['Kinase activity'])
  await expect(card.getByTestId('legend-full')).toContainText(`as fitted, ${label}`)
  await expect(card.locator('path.fitted')).toHaveAttribute('d', /^M/)
  // a point per output of the run's grid (241 from 0 to t_end, and its measured times)
  expect(((await card.locator('path.fitted').getAttribute('d')) ?? '').split(/[ML]/).filter(Boolean).length).toBeGreaterThanOrEqual(241)
  await clean(page)
})
