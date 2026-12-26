// Zen mode's link and its ways out (H3b), in a real page over the demo snapshot (invented data): Zen's knobs fold is in
// the link and no toggle is a page to go back to; the dose response and its Δ are not Zen's, and are not simulated
// there; the network is rebuilt once per result, never per slider move.
import type { Page } from '@playwright/test'
import { PANEL } from '../../src/lib/explore/panels'
import { test, expect } from './fixtures'

const MODEL = '/model/run-open-1'
const x = (...items: unknown[]) => encodeURIComponent(JSON.stringify(items))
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

/** Every simulatePrepared job posted to a worker (as model.spec.ts counts them): the simulations the page asked for. */
async function countJobs(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { jobs: number[] }
    w.jobs = []
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, m: unknown, t?: Transferable[] | StructuredSerializeOptions) {
      if ((m as { type?: string } | null)?.type === 'simulatePrepared') w.jobs.push((m as { id: number }).id)
      return post.call(this, m, t as StructuredSerializeOptions)
    } as typeof post
  })
  return () => page.evaluate(() => (window as unknown as { jobs: number[] }).jobs.length)
}

test.describe('the dose response in Zen', () => {
  test("the dose response and its Δ are not Zen's: their controls are off, with one sentence, and no dose is simulated there", async ({ page, go }) => {
    const jobs = await countJobs(page)
    await go(`${MODEL}?zen=1&dd=1&x=${x(['dose', ['inhibit', 'K10001', 0.8]])}`)
    await laidOut(page)
    await expect(page.locator('.lg-left .lg-sub')).toContainText('Inhibit K10001')
    // as fitted and your change, and no dose
    await expect.poll(jobs).toBe(2)
    await page.waitForTimeout(500)
    expect(await jobs()).toBe(2)
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('button', { name: 'Options of Inhibit K10001' }).click()
    const options = knobs.getByTestId('knob-options')
    // as they are, and off: Zen draws neither
    const dose = options.getByRole('switch', { name: 'Dose response' })
    await expect(dose).toBeDisabled()
    await expect(dose).toHaveAttribute('aria-checked', 'true')
    const dd = options.getByRole('checkbox', { name: 'Δ: each dose as its change from the model as fitted' })
    await expect(dd).toBeDisabled()
    await expect(dd).toBeChecked()
    await expect(options.getByTestId('dose-zen')).toHaveText("Not in Zen mode: the dose response and its Δ are drawn on the Explorer's cards, so Zen neither changes nor simulates them.")
    // they are the Explorer's: back there, its four doses are simulated and drawn, in its Δ view
    await page.getByTestId('zen-exit').click()
    const card = page.getByTestId('card').first()
    await expect(card.locator('path.dose')).toHaveCount(4)
    await expect(card.getByTestId('delta-axis')).toBeAttached()
    expect(await jobs()).toBe(6)
    // in the Explorer they are live
    await knobs.getByRole('button', { name: 'Options of Inhibit K10001' }).click()
    await expect(knobs.getByTestId('knob-options').getByRole('switch', { name: 'Dose response' })).toBeEnabled()
    await expect(knobs.getByTestId('dose-zen')).toHaveCount(0)
  })
})

test.describe("Zen's network", () => {
  test('zen rebuilds its network once per result, never per slider move', async ({ page, go }) => {
    // every document the page gives the viewer (its mount, then each setValues), when: your change's values, the words
    // of why none is drawn (meta.value.same) and the subtitle; and the words it is given alone (setMeta)
    await page.addInitScript(() => {
      type Meta = { subtitle?: string; value?: { same?: string | null } }
      type Doc = { series?: unknown; meta?: Meta }
      type View = { setValues: (d: Doc) => void; setMeta: (m: Meta) => void }
      const w = window as unknown as { docs: Seen[]; words: string[] }
      type Seen = { at: number; series: string; same: string; subtitle: string }
      w.docs = []
      w.words = []
      const seen = (d: Doc) => {
        w.docs.push({ at: performance.now(), series: JSON.stringify(d.series), same: d.meta?.value?.same ?? '', subtitle: d.meta?.subtitle ?? '' })
        w.words.push(d.meta?.subtitle ?? '')
      }
      let api: { mount: (el: unknown, d: Doc, o: unknown) => View } | undefined
      Object.defineProperty(window, 'LiveGraph', {
        configurable: true,
        get: () => api,
        set(a) {
          const mount = a.mount
          a.mount = (el: unknown, d: Doc, o: unknown) => {
            const view = mount(el, d, o)
            seen(d)
            const set = view.setValues
            view.setValues = (doc: Doc) => {
              seen(doc)
              set(doc)
            }
            const meta = view.setMeta
            view.setMeta = (m: Meta) => {
              w.words.push(m.subtitle ?? '')
              meta(m)
            }
            return view
          }
          api = a
        },
      })
    })
    await go(`${MODEL}?zen=1&x=${x(['inhibit', 'K10001', 0.2])}`)
    await laidOut(page)
    const sub = page.locator('.lg-left .lg-sub')
    await expect(sub).toHaveText('Inhibit K10001 · 20 %')
    const knobs = page.getByTestId('knobs')
    await knobs.getByTestId('knob-filter').fill('Inhibit K10001')
    const slider = knobs.getByRole('slider', { name: 'Inhibit K10001' })
    const b = (await slider.boundingBox())!
    const y = b.y + b.height / 2
    const docs = () => page.evaluate(() => (window as unknown as { docs: { at: number; series: string; same: string; subtitle: string }[] }).docs)
    const before = (await docs()).length
    await page.mouse.move(b.x + b.width * 0.2, y)
    await page.mouse.down()
    for (let i = 0; i < 2; i++) {
      await page.mouse.move(b.x + b.width - 7, y, { steps: 20 })
      await page.mouse.move(b.x + 7, y, { steps: 20 })
    }
    await page.mouse.move(b.x + b.width * 0.6, y, { steps: 10 })
    const up = await page.evaluate(() => performance.now())
    await page.mouse.up()
    // let go: the subtitle names the change drawn, the one let go
    const status = knobs.locator('[data-row="inhibit:K10001"]').getByTestId('knob-status')
    await expect(status).toHaveText(/^\d+ %$/)
    await expect(sub).toHaveText(`Inhibit K10001 · ${await status.textContent()}`)
    await page.waitForTimeout(300)
    // while the slider was held, each rebuild brought a new result, or new words of why none is drawn: never the same
    // values and words twice in a row (the knob's own words go alone, setMeta)
    const all = await docs()
    const held = all.filter((d, i) => i >= before && d.at < up).length
    expect(held).toBeGreaterThan(5)
    for (let i = before; i < before + held; i++) {
      const [a, b] = [all[i - 1], all[i]]
      expect(a.series === b.series && a.same === b.same, `document ${i} (${b.subtitle}) has the values and words of the one before (${a.subtitle})`).toBe(false)
    }
    // the words the viewer was given last are the ones shown
    expect((await page.evaluate(() => (window as unknown as { words: string[] }).words)).at(-1)).toBe(await sub.textContent())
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
