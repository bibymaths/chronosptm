// Zen mode's link and its ways out (H3b), in a real page over the demo snapshot (invented data): Zen's knobs fold is in
// the link and no toggle is a page to go back to; the dose response and its Δ are not Zen's, and are not simulated
// there; the network is rebuilt once per result, never per slider move.
import type { Page } from '@playwright/test'
import { PANEL } from '../../src/lib/explore/panels'
import { test, expect } from './fixtures'

const MODEL = '/model/run-open-1'
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash)
const width = async (page: Page, testid: string) => Math.round((await page.getByTestId(testid).boundingBox())!.width)
/** the first layout has landed: the network is shown */
const laidOut = (page: Page) => expect(page.getByTestId('zen-net')).toHaveAttribute('data-laid', 'true')

test.describe("Zen's link", () => {
  test("zen's knobs fold is in the link, apart from the Explorer's, and no toggle is a page to go back to", async ({ page, go }) => {
    await go(MODEL)
    const entries = await page.evaluate(() => history.length)
    await page.getByTestId('zen-mode').click()
    await laidOut(page)
    expect(hash(page)).not.toContain('zknobs')
    await page.getByTestId('knobs-toggle').click()
    await expect.poll(() => hash(page)).toContain('zknobs=closed')
    await expect.poll(() => width(page, 'knobs')).toBe(PANEL.rail)
    // left, Zen's fold stays in the link for its next opening; the Explorer's knobs are as they were
    await page.getByTestId('zen-exit').click()
    await expect(page.getByTestId('transport')).toBeVisible()
    expect(hash(page)).toContain('zknobs=closed')
    expect(hash(page)).not.toMatch(/[?&]knobs=/)
    expect(await width(page, 'knobs')).toBe(PANEL.knobsDefault)
    await page.getByTestId('zen-mode').click()
    await laidOut(page)
    await expect.poll(() => width(page, 'knobs')).toBe(PANEL.rail)
    // shown again: open is the default, left out of the link
    await page.getByTestId('knobs-toggle').click()
    await expect.poll(() => hash(page)).not.toContain('zknobs')
    await expect.poll(() => width(page, 'knobs')).toBe(PANEL.knobsDefault)
    // entering, folding and leaving each replaced the history entry: none is a page to go back to
    await page.getByTestId('zen-exit').click()
    await expect(page.getByTestId('transport')).toBeVisible()
    expect(await page.evaluate(() => history.length)).toBe(entries)
  })

  test('a shared link of Zen with its knobs folded opens with them folded', async ({ page, go }) => {
    await go(`${MODEL}?zen=1&zknobs=closed`)
    await laidOut(page)
    await expect.poll(() => width(page, 'knobs')).toBe(PANEL.rail)
    await expect(page.getByTestId('knobs').getByRole('tab')).toHaveCount(0)
    await expect(page.getByTestId('notice')).toHaveCount(0)
  })
})

// Where Zen cannot be shown, the page says why and keeps a way out. The files are answered by the test (no service
// worker, so every request reaches page.route, as in atlas.spec.ts's tampered file).
test.describe('where Zen cannot be shown', () => {
  test.use({ serviceWorkers: 'block' })

  test("zen's code that does not load is said in words, with Leave Zen", async ({ page, go, pageErrors }) => {
    await page.route(/\/assets\/Zen-[^/]+\.js$/, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }))
    await go(`${MODEL}?zen=1`)
    const failed = page.getByTestId('zen-failed')
    await expect(failed.getByRole('alert')).toHaveText(/^Zen mode could not be loaded in this browser: .+\.$/)
    await expect(failed.locator('h1')).toHaveText('run-open-1')
    // no Exit Zen here: the top bar stays
    await expect(page.getByTestId('open-palette')).toBeVisible()
    await failed.getByRole('button', { name: 'Leave Zen' }).click()
    await expect.poll(() => hash(page)).not.toContain('zen=1')
    await expect(page.getByTestId('transport')).toBeVisible()
    await expect(page.getByTestId('zen-failed')).toHaveCount(0)
    await expect(page.getByTestId('zen-mode')).toBeFocused()
    // the browser's own report of the module it could not load is expected here; any other error still fails
    const expected = (e: string) => /Zen-[^/ ]+\.js|status of 404|dynamically imported module/.test(e)
    pageErrors.splice(0, pageErrors.length, ...pageErrors.filter((e) => !expected(e)))
  })
})

// The top bar is left out only while Zen is shown (or on its way): what is shown in its place, which has no Exit Zen,
// keeps it.
test.describe('the top bar on a Zen link', () => {
  test('zen shown: no top bar', async ({ page, go }) => {
    await go(`${MODEL}?zen=1`)
    await laidOut(page)
    await expect(page.getByTestId('zen-exit')).toBeVisible()
    await expect(page.getByTestId('open-palette')).toHaveCount(0)
  })

  test('a run the snapshot does not have keeps the top bar', async ({ page, go }) => {
    await go('/model/run-invented-none?zen=1')
    await expect(page.locator('main h1')).toHaveText('Model not found')
    await expect(page.getByTestId('open-palette')).toBeVisible()
    await expect(page.getByTestId('zen')).toHaveCount(0)
  })

  test.describe('a file or code that could not be read', () => {
    test.use({ serviceWorkers: 'block' })

    test('a run whose file is refused keeps the top bar', async ({ page }, info) => {
      await page.route('**/data/export/measurements.parquet', async (route) => {
        const res = await route.fetch()
        const body = Buffer.from(await res.body())
        body[body.length >> 1] ^= 0xff
        await route.fulfill({ response: res, body })
      })
      await page.goto(`/${String(info.project.metadata.query ?? '')}#${MODEL}?zen=1`)
      await expect(page.locator('main [data-testid=failed]')).toBeVisible()
      await expect(page.getByTestId('open-palette')).toBeVisible()
      await expect(page.getByTestId('zen')).toHaveCount(0)
    })

    test("the model page's code that does not load is said, and keeps the top bar", async ({ page, pageErrors }, info) => {
      await page.route(/\/assets\/Model-[^/]+\.js$/, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }))
      await page.goto(`/${String(info.project.metadata.query ?? '')}#${MODEL}?zen=1`)
      await expect(page.getByTestId('page-failed')).toHaveText(/^The model page could not be loaded in this browser: .+\.$/)
      await expect(page.getByTestId('open-palette')).toBeVisible()
      const expected = (e: string) => /Model-[^/ ]+\.js|status of 404|dynamically imported module/.test(e)
      pageErrors.splice(0, pageErrors.length, ...pageErrors.filter((e) => !expected(e)))
    })
  })
})
