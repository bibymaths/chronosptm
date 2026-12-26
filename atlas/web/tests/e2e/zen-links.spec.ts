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
