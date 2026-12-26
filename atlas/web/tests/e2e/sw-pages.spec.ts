// The service worker answers each page, and each worker the page starts, from that page's version (public/sw.js): it
// records the version by client id in Cache Storage atlas-pages. A dedicated worker's record needs the browser to give
// the worker's script request a resultingClientId; this checks that it does, with sbmlsim-core's pool workers.
import type { Page } from '@playwright/test'
import { test, expect, settled } from './fixtures'

/** the versions atlas-pages records, by client, and this page's own (index.html's <meta name="atlas-version">) */
const records = (page: Page) =>
  page.evaluate(async () => {
    const c = await caches.open('atlas-pages')
    const versions: string[] = []
    for (const r of await c.keys()) if (r.url.includes('/__atlas/page/')) versions.push(await (await c.match(r))!.text())
    return { versions, mine: document.querySelector('meta[name="atlas-version"]')?.getAttribute('content') ?? null }
  })

test('the worker records the version of a page and of the engine workers it starts', async ({ page, go }) => {
  await go('/')
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30_000 })
  await page.reload() // a navigation the worker answers
  await settled(page)
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30_000 })
  const before = await records(page)
  expect(before.mine).toMatch(/^[0-9a-f]{16}$/)
  const mine = (r: { versions: string[] }) => r.versions.filter((v) => v === before.mine).length
  expect(mine(before)).toBeGreaterThanOrEqual(1)
  // the Explorer runs the model: sbmlsim-core's pool starts its workers (same document: no new page)
  await page.evaluate(() => (location.hash = '#/model/run-open-1?entity=K10001'))
  await expect(page.getByTestId('engine-status')).toContainText('simulated by the atlas (sbmlsim-core 0.106.0)')
  await expect.poll(async () => mine(await records(page)), { timeout: 15_000 }).toBeGreaterThan(mine(before))
})
