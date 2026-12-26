// chronosptm atlas: adapted from alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/tests/fixtures.ts;
// MIT, © 2026 Abhinav Mishra. See COPIED.md.
// Changed: the guard is alignwave's (every request of the page and its workers must be same-origin, blob: or data:;
// anything else fails the test). Added: `go` (opens a route in the project's mode: ?coi=0 when not isolated),
// `settled` (waits until the page has finished reading), `pageErrors` (an uncaught error or a console error fails the
// test) and `oneScroller` (only main#main scrolls: neither the document nor anything inside main but the Explorer's
// panels).
import { test as base, expect, type Page } from '@playwright/test'

export const test = base.extend<{ networkGuard: void; pageErrors: string[]; go: (route: string) => Promise<void> }>({
  networkGuard: [
    async ({ context, baseURL }, use) => {
      const origin = new URL(baseURL ?? 'http://127.0.0.1').origin
      const offending: string[] = []
      context.on('request', (req) => {
        const url = req.url()
        if (url.startsWith('blob:') || url.startsWith('data:')) return
        try {
          if (new URL(url).origin === origin) return
        } catch {
          /* unparsable: an offence */
        }
        offending.push(`${req.method()} ${url}`)
      })
      await use()
      expect(offending, 'requests that leave the page').toEqual([])
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`console.error: ${m.text()}`)
      })
      await use(errors)
      expect(errors, 'uncaught errors and console errors in the page').toEqual([])
    },
    { auto: true },
  ],
  go: async ({ page }, use, info) => {
    const query = String(info.project.metadata.query ?? '')
    await use(async (route: string) => {
      await page.goto(`/${query}#${route}`)
      await settled(page)
    })
  },
})

/** Waits until the page's main region has a heading and no "Reading…/Opening…/Checking…" status is left. */
export async function settled(page: Page) {
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(page.getByTestId('loading')).toHaveCount(0)
  await expect(page.locator('main [role=status]').filter({ hasText: /^(Reading|Opening|Checking|Loading)/ })).toHaveCount(0)
}

/** As settled(), with locator.waitFor and waitForFunction only (no `expect`: see the axe tests in atlas.spec.ts). */
export async function settledWithoutExpect(page: Page) {
  await page.locator('main h1').first().waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-testid=loading]') && ![...document.querySelectorAll('main [role=status]')].some((e) => /^(Reading|Opening|Checking|Loading)/.test(e.textContent ?? '')), null, { timeout: 30_000 })
}

/** Exactly one vertical scroller: main#main. The document does not scroll, and nothing else that can scroll overflows,
 *  except a panel of the Explorer that scrolls inside the window by design (marked data-scroll-panel). */
export async function oneScroller(page: Page) {
  const r = await page.evaluate(() => {
    const doc = document.scrollingElement!
    const others: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.id === 'main' || el.hasAttribute('data-scroll-panel')) continue
      const oy = getComputedStyle(el).overflowY
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0) others.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${[...el.classList].join('.')}`)
    }
    return { doc: doc.scrollHeight - doc.clientHeight, others }
  })
  expect(r.doc, 'the document scrolls').toBeLessThanOrEqual(1)
  expect(r.others, 'scrollers besides main').toEqual([])
}

/** No refused or failed file, no alert, no failed panel. */
export async function clean(page: Page) {
  await expect(page.locator('[data-testid=refused], [data-testid=failed], main [role=alert]')).toHaveCount(0)
  await expect(page.getByText(/Panel failed/)).toHaveCount(0)
}

export { expect }
