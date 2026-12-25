// The built site over the demo snapshot (invented data): every page type, the link crawl, secrets, a tampered file,
// offline use, accessibility, the posterior slider, similarity parity with the precomputed top-k, SQL and exports.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, settled, clean, oneScroller } from './fixtures'

const QUERY = encodeURIComponent('measured|Synthetic2026_atlas_open|P10001-S-5-phospho|ptm_site||r1')
export const ROUTES: Record<string, string> = {
  home: '/',
  about: '/about',
  files: '/files',
  study: '/study/Synthetic2026_atlas_open',
  'study (citation)': '/study/Synthetic2026_atlas_second',
  run: '/run/run-open-1',
  site: '/site/P10001-S-5-phospho',
  protein: '/protein/P10001',
  kinase: '/kinase/Z9ZZK6',
  tf: '/tf/Z9ZZT1',
  network: '/network/Z9ZZK6?hops=2',
  source: '/source/Synthetic2026_atlas_open-ptmcurve',
  'source (gallery)': '/source/INVENTED1',
  similar: `/similar/${QUERY}`,
  sql: '/sql',
  'not found': '/no-such-page',
}

test.describe('every page type', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name} renders`, async ({ page, go }) => {
      await go(route)
      await clean(page)
      if (name === 'not found') await expect(page.locator('main h1').first()).toHaveText('No such page')
      else await expect(page.locator('main h1').first()).not.toHaveText('No such page')
      await oneScroller(page)
    })
  }
  test('the run page draws the viewer panels and the rivals', async ({ page, go }) => {
    await go(ROUTES.run)
    await expect(page.getByText('Run overview')).toBeVisible()
    await page.getByTestId('run-tab-fit').click()
    await expect(page.locator('[id^=panel-]').first()).toBeVisible()
    await expect(page.getByText('a comparison under the stated assumption, computed by the atlas; the tools did not rank these runs').first()).toBeVisible()
    await expect(page.getByTestId('no-insilico')).toBeVisible()
    await clean(page)
  })
  test('the study with a citation shows it, the other says none was given', async ({ page, go }) => {
    await go(ROUTES['study (citation)'])
    await expect(page.getByTestId('study-citation')).toContainText('Invented, A. & Madeup, B.')
    await go(ROUTES.study)
    await expect(page.getByTestId('study-citation')).toContainText('no citation was given')
  })
})

test('isolation matches the project', async ({ page, go }, info) => {
  await go('/about')
  const isolated = info.project.metadata.mode === 'isolated'
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(isolated)
  await expect(page.getByTestId('coi')).toHaveText(isolated ? 'yes' : 'no')
})

test('internal links all resolve (crawl)', async ({ page, go }) => {
  test.setTimeout(600_000)
  const seen = new Set<string>()
  const queue = ['/']
  const secrets = secretNames()
  while (queue.length && seen.size < 90) {
    const route = queue.shift()!
    if (seen.has(route)) continue
    seen.add(route)
    await go(route)
    await expect(page.locator('main h1').first(), `page ${route}`).not.toHaveText('No such page')
    await clean(page)
    await oneScroller(page)
    const text = await page.locator('body').innerText()
    for (const s of secrets) expect(text.includes(s), `secret name ${s} on ${route}`).toBe(false)
    const hrefs = await page.locator('a[href^="#/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.slice(1)))
    for (const h of hrefs) if (!seen.has(h) && !queue.includes(h)) queue.push(h)
  }
  expect(seen.size).toBeGreaterThan(25)
})

test('every file link of the Files page downloads', async ({ page, go, request }) => {
  await go('/files')
  const hrefs = await page.getByTestId('files').locator('a').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))
  expect(hrefs.length).toBeGreaterThan(30)
  for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200)
})

test('the third-party licences are served, and linked from About and from every page footer', async ({ page, go, request }) => {
  await go('/about')
  const about = await page.getByTestId('third-party-licences').evaluate((a) => (a as HTMLAnchorElement).href)
  const foot = await page.getByTestId('site-footer').getByRole('link', { name: 'Third-party licences' }).evaluate((a) => (a as HTMLAnchorElement).href)
  expect(foot).toBe(about)
  expect(new URL(about).pathname).toMatch(/\/THIRD_PARTY-LICENSES\.txt$/)
  const res = await request.get(about)
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toMatch(/^text\/plain/)
  const text = await res.text()
  for (const s of ['1. The chronosptm atlas site', 'phoskintime-vis v0.6.0', 'alignwave v0.1.0', 'ptmcurve v0.6.0', 'Copyright (c) 2021 Guido Zuidhof', 'SIL OPEN FONT LICENSE Version 1.1', '4. npm packages bundled into the site', 'svelte@5.59.2', 'svelteplot@0.14.2', 'hyparquet@1.33.2', 'fzstd@0.1.1', 'apache-arrow@17.0.0', '@duckdb/duckdb-wasm@1.33.1-dev57.0', 'Stichting DuckDB Foundation', '# Copied and adapted files']) expect(text, s).toContain(s)
  await go('/files')
  await expect(page.getByTestId('site-footer').getByRole('link', { name: 'Third-party licences' })).toHaveAttribute('href', './THIRD_PARTY-LICENSES.txt')
})

function secretNames(): string[] {
  const p = process.env.ATLAS_SECRET_NAMES
  if (!p || !existsSync(p)) throw new Error('set ATLAS_SECRET_NAMES to the demo snapshot’s secret_names.json (atlas/tests/invented.py writes it)')
  return JSON.parse(readFileSync(p, 'utf8')) as string[]
}

test('no secret name in dist/', async ({ browserName }, info) => {
  void browserName
  test.skip(info.project.name !== 'chromium-isolated', 'a file scan: once is enough')
  const names = secretNames().map((s) => Buffer.from(s))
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
  test('is refused, and nothing from it is shown', async ({ page, go }) => {
    await page.route('**/data/export/measurements.parquet', async (route) => {
      const res = await route.fetch()
      const body = Buffer.from(await res.body())
      body[body.length >> 1] ^= 0xff
      await route.fulfill({ response: res, body })
    })
    await go(ROUTES.site)
    await expect(page.getByTestId('refused')).toContainText('export/measurements.parquet')
    await expect(page.getByText(/^Measured, Synthetic2026_atlas_open/)).toHaveCount(0)
  })
})

test('works offline after the first load', async ({ page, go, context }, info) => {
  await go('/')
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30_000 })
  await go(ROUTES.site)
  await go(ROUTES.run)
  await expect(page.getByText('Run overview')).toBeVisible()
  await page.waitForTimeout(1500)
  await context.setOffline(true)
  await page.reload()
  await settled(page)
  await clean(page)
  await go(ROUTES.site)
  await expect(page.getByText(/^Measured, Synthetic2026_atlas_open/).first()).toBeVisible()
  await clean(page)
  await context.setOffline(false)
  void info
})

// Under the Playwright test runner, Firefox 159's content process sometimes exits on SIGSEGV while axe walks a page
// ("process N exited on signal 11"; the call fails with "Page crashed"), on any of the larger pages, with or without
// its sandbox, with or without the fixtures. The same pages and axe calls through playwright-core alone did not crash
// in 64 runs. A crashed page is opened again in a new tab, at most twice; each crash is recorded as an annotation.
const crashed = (e: unknown) => /Page crashed|Target crashed/.test(String((e as Error)?.message ?? e))

test.describe('accessibility (axe)', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name}`, async ({ page, context, go, pageErrors, browserName }, info) => {
      await go(route)
      let p = page
      for (let attempt = 1; ; attempt++) {
        try {
          if (name === 'run') await expect(p.getByText('Run overview')).toBeVisible()
          const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
          expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
          return
        } catch (e) {
          if (browserName !== 'firefox' || !crashed(e) || attempt === 3) throw e
          info.annotations.push({ type: 'firefox page crashed', description: `attempt ${attempt}: ${String((e as Error).message).split('\n')[0]}` })
          p = await context.newPage()
          p.on('pageerror', (x) => pageErrors.push(`uncaught: ${x.message}`))
          p.on('console', (m) => {
            if (m.type() === 'error') pageErrors.push(`console.error: ${m.text()}`)
          })
          await p.goto(`/${String(info.project.metadata.query ?? '')}#${route}`)
          await settled(p)
        }
      }
    })
  }
})

test('the length-scale slider recomputes ptmcurve’s posterior in the browser', async ({ page, go }) => {
  await go(ROUTES.source)
  await expect(page.getByText(/^Module: ptmcurve v0\.6\.0 posterior/)).toBeVisible()
  const before = await page.getByTestId('ell-value').innerText()
  await expect(page.getByText(/recomputed in the browser at ℓ/)).toHaveCount(0)
  await page.getByTestId('ell').fill('250')
  await expect(page.getByTestId('ell-value')).not.toHaveText(before)
  await expect(page.getByText(/derived \(ptmcurve\), recomputed in the browser at ℓ = /).first()).toBeVisible()
  await clean(page)
})

test('compare with every curve equals the precomputed top-k, bit for bit', async ({ page, go }) => {
  await go(ROUTES.similar)
  await page.getByTestId('compare-all').click()
  await expect(page.getByTestId('equal-precomputed')).toHaveText('Equal to the precomputed list, bit for bit.', { timeout: 60_000 })
  await clean(page)
})

test('Fréchet has no default time scale', async ({ page, go }) => {
  await go(ROUTES.similar)
  await page.getByText('Fréchet distance with time').click()
  await expect(page.getByTestId('compare-all')).toBeDisabled()
  await page.getByTestId('time-scale').fill('30')
  await expect(page.getByTestId('compare-all')).toBeEnabled()
})

test('SQL over the snapshot, read-only', async ({ page, go }, info) => {
  await go(ROUTES.sql)
  await page.getByTestId('sql-start').click()
  await expect(page.getByTestId('sql-status')).toContainText('DuckDB ready', { timeout: 90_000 })
  if (info.project.metadata.mode === 'plain') await expect(page.getByTestId('sql-status')).not.toContainText('coi bundle')
  await page.getByTestId('sql-run').click()
  await expect(page.getByRole('heading', { name: /^Result: 4 rows/ })).toBeVisible()
  await page.getByTestId('sql-input').fill("COPY (SELECT 1) TO 'x.csv'")
  await page.getByTestId('sql-run').click()
  await expect(page.getByTestId('sql-error')).toContainText('Read-only queries only')
})

test('a panel exports CSV and SVG with the provenance footer', async ({ page, go }) => {
  await go(ROUTES.site)
  const card = page.locator('section, article, div').filter({ has: page.getByRole('heading', { name: 'Measured, Synthetic2026_atlas_open (ptm_site)' }) }).last()
  await card.getByTestId('panel-menu').click()
  const [csv] = await Promise.all([page.waitForEvent('download'), card.getByTestId('export-csv').click()])
  const text = readFileSync(await csv.path(), 'utf8')
  expect(text).toContain('measured')
  expect(text).toMatch(/sha256/)
  await card.getByTestId('panel-menu').click()
  const [svg] = await Promise.all([page.waitForEvent('download'), card.getByTestId('export-svg').click()])
  const s = readFileSync(await svg.path(), 'utf8')
  expect(s).toContain('<svg')
  expect(s).toContain('atlas-2026-01-01')
})
