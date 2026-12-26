// The Model page (#/model/<run_id>), the Explorer of a run's fitted model, over the demo snapshot (invented data): the
// network band, the curves and the knobs panel, each hidden, shown and resized; a model that cannot run here; the
// network band's renderers in a real page (moved here from F4); and the curves' CSV.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { DISTANCE_WORDS } from '../../src/lib/data/words'
import { PANEL } from '../../src/lib/explore/panels'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, settled, settledWithoutExpect, clean } from './fixtures'

const MODEL = '/model/run-open-1'
const LABEL = 'simulated by the atlas (sbmlsim-core 0.106.0)'
const x = (...items: unknown[]) => encodeURIComponent(JSON.stringify(items))
const KNOCKOUT = x(['knockout', 'K10001'])

/** The page's run-open-1 with one of its JSON files changed (atlas.json then lists the new sha256, as a snapshot sealed that
 *  way would). The service worker is blocked in the tests that use it, so every file comes from the routes. */
async function patchJson(page: Page, path: string, change: (p: any) => void) {
  const parity = JSON.parse(readFileSync(`dist/data/${path}`, 'utf8'))
  change(parity)
  const body = Buffer.from(JSON.stringify(parity))
  const sha256 = createHash('sha256').update(body).digest('hex')
  await page.route('**/data/atlas.json', async (route) => {
    const res = await route.fetch()
    const atlas = await res.json()
    Object.assign(atlas.files.find((f: { path: string }) => f.path === path), { sha256, bytes: body.byteLength })
    await route.fulfill({ response: res, body: JSON.stringify(atlas) })
  })
  await page.route(`**/data/${path}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }))
}

const patchParity = (page: Page, change: (p: any) => void) => patchJson(page, 'runs/run-open-1/engine/parity.json', change)

const box = async (page: Page, testid: string) => (await page.getByTestId(testid).boundingBox())!
/** A path's curve whatever the plot's height: its x in px, its y over the path's own range (0 to 1). */
const shape = (d: string | null) => {
  const pts = [...(d ?? '').matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
  const ys = pts.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys)
  return pts.map(([px, py]) => [px, (py - lo) / (hi - lo || 1)])
}
/** The width (px) the site's sidebar took until it went (G1). The transport spans the Explorer's full width, and the
 *  page keeps a 1024 px layout in a narrower window, so no layout of the site makes the transport narrower than 1024 px
 *  now; to keep checking it as narrow as it was beside the sidebar (794 px at 1024, 870 px at 1100), a transport test
 *  takes this width off the main column with a style of its own. (The cards and the band are narrowed for real, by the
 *  knobs panel: widestKnobs.) */
const OLD_SIDEBAR = 230
const narrowByOldSidebar = async (page: Page) => {
  const before = (await box(page, 'transport')).width
  await page.addStyleTag({ content: `main#main { margin-left: ${OLD_SIDEBAR}px; }` })
  await expect.poll(async () => (await box(page, 'transport')).width).toBe(before - OLD_SIDEBAR)
}
/** The narrowest curves' column (cards and band) a visitor can have: the knobs panel at its widest. PANEL.knobsMax is
 *  knobsDefault + 230 px, so at 1024 px the column is as wide as it was beside the old sidebar with the default panel.
 *  Kept in this browser before the page reads its sizes (call before go); `atWidestKnobs` checks it took. */
const widestKnobs = (page: Page) =>
  page.addInitScript((sizes) => localStorage.setItem('atlas.panels', JSON.stringify(sizes)), { bandHeight: PANEL.bandDefault, knobsWidth: PANEL.knobsMax })
const atWidestKnobs = async (page: Page) => expect((await box(page, 'knobs')).width).toBe(PANEL.knobsMax)
/** two of the browser's rendering updates: every ResizeObserver has reported, the page is as it is drawn */
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
/** The engine has answered: a simulation, or the stored curves when the model does not run here. */
const answered = (page: Page) => expect(page.getByTestId('engine-status')).toHaveText(/simulated by the atlas|stored trajectories/)

/** A knob row's status in words. */
const status = (page: Page, row: string) => page.getByTestId('knobs').locator(`[data-row="${row}"]`).getByTestId('knob-status')

test.describe('the Explorer', () => {
  test('model opens with the band closed, cascade, and the knobs shown', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    await clean(page)
    const band = page.getByTestId('net-band')
    await expect(page.getByTestId('net-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect(band).toContainText('Network')
    await expect(band.getByRole('button', { name: 'Cascade' })).toHaveAttribute('aria-pressed', 'true')
    await expect(band.getByRole('button', { name: 'SBGN' })).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('net-changes')).toHaveText('no change')
    await expect(page.getByTestId('net-cascade')).toHaveCount(0)
    expect((await box(page, 'net-band')).height).toBeLessThanOrEqual(40)
    const knobs = page.getByTestId('knobs')
    await expect(knobs).toBeVisible()
    await expect(knobs.getByRole('tab')).toHaveText(['Experiments', 'Parameters', 'Changes'])
    expect(Math.round((await box(page, 'knobs')).width)).toBe(330)
    // the first gene of the model: its two sites, mRNA and protein
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP1')
    await expect(page.getByTestId('card').locator('h3')).toHaveText(['S5 phospho', 'T9 phospho', 'mRNA', 'Protein'])
    await expect(page.getByTestId('engine-status')).toContainText(LABEL)
    const legend = page.getByTestId('card').first().getByTestId('legend')
    await expect(legend).toContainText('measured')
    await expect(legend).toContainText(`as fitted, ${LABEL}`)
    await expect(legend).not.toContainText('your change')
  })

  test('the band opens and closes, and the knobs fold to a rail; the URL keeps both', async ({ page, go }) => {
    await go(MODEL)
    await page.getByTestId('net-toggle').click()
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    await expect(page).toHaveURL(/[?&]net=open/)
    // the rows outside the band's column have fixed heights (the transport its token), so its limits, and the default
    // 320 px within them, are the same in every browser
    expect((await box(page, 'transport')).height).toBe(PANEL.transport)
    expect(Math.round((await box(page, 'net-band')).height)).toBe(320)
    await page.getByTestId('knobs-toggle').click()
    await expect(page).toHaveURL(/[?&]knobs=closed/)
    await expect(page.getByTestId('knobs').getByRole('tab')).toHaveCount(0)
    expect(Math.round((await box(page, 'knobs')).width)).toBe(48)
    await page.reload()
    await settled(page)
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    expect(Math.round((await box(page, 'knobs')).width)).toBe(48)
    await page.getByTestId('net-toggle').click()
    await expect(page.getByTestId('net-cascade')).toHaveCount(0)
    await expect(page).not.toHaveURL(/net=/)
    await page.getByTestId('knobs-toggle').click()
    await expect(page.getByTestId('knobs').getByRole('tab')).toHaveCount(3)
    await expect(page).not.toHaveURL(/knobs=/)
  })

  test('each panel hides and the URL keeps it; band and curves are never both hidden', async ({ page, go }) => {
    await go(MODEL)
    const before = await box(page, 'curves')
    // hiding the curves while the band is closed opens the band, which takes their room
    await page.getByTestId('plots-toggle').click()
    await expect(page).toHaveURL(/[?&]plots=closed/)
    await expect(page).toHaveURL(/[?&]net=open/)
    await expect(page.getByTestId('card')).toHaveCount(0)
    await expect(page.getByTestId('curves')).toContainText('Curves')
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    expect((await box(page, 'curves')).height).toBeLessThanOrEqual(40)
    expect((await box(page, 'net-band')).height).toBeGreaterThan(before.height - 40)
    await page.reload()
    await settled(page)
    await expect(page.getByTestId('card')).toHaveCount(0)
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    // hiding the band while the curves are hidden opens the curves
    await page.getByTestId('net-toggle').click()
    await expect(page.getByTestId('card')).toHaveCount(4)
    await expect(page.getByTestId('net-cascade')).toHaveCount(0)
    await expect(page).not.toHaveURL(/plots=|net=/)
    // a link that closes both shows the curves, and says why
    await go(`${MODEL}?net=closed&plots=closed`)
    await expect(page.getByTestId('card')).toHaveCount(4)
    await expect(page.getByTestId('notice')).toContainText('the band and the curves cannot both be closed')
  })

  test('the splitters resize the band and the knobs within their limits, by mouse and by keyboard; sizes survive a reload; a double click restores the default', async ({ page, go }) => {
    await go(`${MODEL}?net=open`)
    const split = page.getByTestId('split-band')
    const height = async () => Math.round((await box(page, 'net-band')).height)
    /** drag a splitter from its middle by (dx, dy), or to the point `to`; every point is inside the window (a pointer
     *  outside it gives Firefox's events no position to follow) */
    const drag = async (testid: string, dx: number, dy: number, to?: { x?: number; y?: number }) => {
      const b = await box(page, testid)
      const x = b.x + b.width / 2, y = b.y + b.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(to?.x ?? x + dx, to?.y ?? y + dy, { steps: 6 })
      await page.mouse.up()
    }
    const view = page.viewportSize()!
    await expect(split).toHaveAttribute('role', 'separator')
    await expect(split).toHaveAttribute('aria-valuenow', '320')
    expect(await height()).toBe(320)
    await drag('split-band', 0, -60)
    expect(await height()).toBe(260)
    await expect(split).toHaveAttribute('aria-valuenow', '260')
    // past the limit (the foot of the window): the curves keep their 240 px
    await drag('split-band', 0, 0, { y: view.height - 2 })
    const max = Number(await split.getAttribute('aria-valuemax'))
    expect(max).toBeGreaterThanOrEqual(320)
    expect(await height()).toBe(max)
    expect((await box(page, 'curves')).height).toBeGreaterThanOrEqual(239)
    await drag('split-band', 0, 0, { y: 2 })
    expect(await height()).toBe(160)
    // the keyboard
    await split.focus()
    await page.keyboard.press('End')
    expect(await height()).toBe(max)
    await page.keyboard.press('Home')
    expect(await height()).toBe(160)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    expect(await height()).toBe(192)
    await page.keyboard.press('ArrowUp')
    expect(await height()).toBe(176)
    // the knobs: 280 to 560 px
    const knobs = page.getByTestId('split-knobs')
    const width = async () => Math.round((await box(page, 'knobs')).width)
    await expect(knobs).toHaveAttribute('aria-valuenow', '330')
    await drag('split-knobs', -100, 0)
    expect(await width()).toBe(430)
    await drag('split-knobs', 0, 0, { x: 2 })
    expect(await width()).toBe(560)
    await drag('split-knobs', 0, 0, { x: view.width - 2 })
    expect(await width()).toBe(280)
    await knobs.focus()
    await page.keyboard.press('ArrowLeft')
    expect(await width()).toBe(296)
    await page.keyboard.press('End')
    expect(await width()).toBe(560)
    await page.keyboard.press('Home')
    expect(await width()).toBe(280)
    // sizes are kept across a reload (local storage), not in the URL
    await expect(page).not.toHaveURL(/176|280/)
    await page.reload()
    await settled(page)
    expect(await height()).toBe(176)
    expect(await width()).toBe(280)
    // a double click restores the default
    await split.dblclick()
    expect(await height()).toBe(320)
    await knobs.dblclick()
    expect(await width()).toBe(330)
  })

  test('the entity picker is a combobox; Escape and Enter give the focus back to Entity ▾', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const button = page.getByTestId('entity-picker')
    const play = page.getByTestId('play')
    await expect(button).toHaveCSS('white-space', 'nowrap')
    await button.click()
    const input = page.getByTestId('entity-search')
    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('role', 'combobox')
    await expect(input).toHaveAttribute('aria-expanded', 'true')
    await expect(input).toHaveAttribute('aria-controls', 'entity-list')
    await expect(page.locator('#entity-list')).toHaveAttribute('role', 'listbox')
    expect(await page.locator('#entity-list > *').evaluateAll((els) => els.map((e) => e.getAttribute('role')))).toEqual(expect.arrayContaining(['option']))
    expect(await page.locator('#entity-list > *').evaluateAll((els) => els.every((e) => e.getAttribute('role') === 'option'))).toBe(true)
    // no match: the list is collapsed and the input says why
    await input.fill('no such entity')
    await expect(input).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('entity-none')).toHaveText('No entity of the model matches.')
    // Escape: the list closes and the focus is on Entity ▾ again, where Space is the button's own, not play's
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(button).toBeFocused()
    await expect(play).toHaveAttribute('aria-label', 'Play')
    await page.keyboard.press('Space')
    await expect(input).toBeFocused()
    await expect(play).toHaveAttribute('aria-label', 'Play')
    // Enter chooses the active option and gives the focus back too
    await input.fill('K10001')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('entity-name')).toHaveText('K10001')
    await expect(button).toBeFocused()
    await expect(input).toHaveCount(0)
    await expect(play).toHaveAttribute('aria-label', 'Play')
  })

  test('the entity picker changes the cards and writes entity to the URL', async ({ page, go }) => {
    await go(MODEL)
    await expect(page.getByTestId('entity-strip')).toContainText('gene')
    await expect(page.getByTestId('entity-strip')).toContainText('P10001')
    await page.getByTestId('entity-picker').click()
    await page.getByTestId('entity-search').fill('GENEP2')
    await expect(page.locator('#entity-list').getByRole('option')).toHaveCount(1)
    await page.getByRole('option', { name: /GENEP2/ }).click()
    await expect(page).toHaveURL(/[?&]entity=P10002/)
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
    await expect(page.getByTestId('card').locator('h3')).toHaveText(['Y3 phospho', 'mRNA', 'Protein'])
    // the kinase, found by its id
    await page.getByTestId('entity-picker').click()
    await page.getByTestId('entity-search').fill('K10001')
    await page.getByRole('option', { name: /K10001/ }).click()
    await expect(page.getByTestId('card').locator('h3')).toHaveText(['Kinase activity'])
    // a site's id opens its gene with that site first
    await go(`${MODEL}?entity=P10001-T-9-phospho`)
    await expect(page.getByTestId('card').locator('h3')).toHaveText(['T9 phospho', 'S5 phospho', 'mRNA', 'Protein'])
  })

  test('the segmented controls show the selected choice in both themes', async ({ page, go }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await go(MODEL)
    for (const [scheme, accent, surface] of [['light', 'rgb(15, 118, 110)', 'rgb(255, 255, 255)'], ['dark', 'rgb(157, 153, 255)', 'rgb(18, 24, 41)']] as const) {
      if (scheme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
      for (const [on, off] of [['Cascade', 'SBGN'], ['Chosen', 'All']]) {
        const pressed = page.getByRole('button', { name: on, exact: true })
        const other = page.getByRole('button', { name: off, exact: true })
        await expect(pressed).toHaveAttribute('aria-pressed', 'true')
        await expect(pressed).toHaveCSS('color', accent)
        await expect(pressed).toHaveCSS('background-color', surface)
        await expect(other).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        expect(await other.evaluate((e) => getComputedStyle(e).color)).not.toBe(accent)
      }
    }
  })
  test('a filled button shows its hover and its keyboard focus in both themes', async ({ page, go }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await go(MODEL)
    await answered(page)
    const play = page.getByTestId('play')
    for (const scheme of ['light', 'dark'] as const) {
      if (scheme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
      await page.mouse.move(0, 0)
      await page.locator('main h1').click()
      const fill = await play.evaluate((e) => getComputedStyle(e).backgroundColor)
      const ink = await play.evaluate((e) => getComputedStyle(e).color)
      await expect(play).toHaveCSS('box-shadow', 'none')
      // hover: a ring of its ink inside the fill, the fill kept
      await play.hover()
      await expect(play).toHaveCSS('box-shadow', `${ink} 0px 0px 0px 2px inset`)
      await expect(play).toHaveCSS('background-color', fill)
      await page.mouse.move(0, 0)
      await expect(play).toHaveCSS('box-shadow', 'none')
      // keyboard focus (reached by Tab): the same ring, and the focus outline outside
      await play.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(play).toBeFocused()
      await expect(play).toHaveCSS('box-shadow', `${ink} 0px 0px 0px 2px inset`)
      await expect(play).toHaveCSS('outline-style', 'solid')
      await page.locator('main h1').click()
    }
  })
})

test.describe('a model that cannot run here', () => {
  test.use({ serviceWorkers: 'block' })

  test('a run that fails parity shows stored trajectories and no knobs', async ({ page, go }) => {
    await patchParity(page, (p) => Object.assign(p, { reproduces: false, n_failed: 3, reason: '3 of 69 stored points differ beyond the tolerance (invented for this test)' }))
    await go(MODEL)
    await answered(page)
    await expect(page.getByTestId('unavailable')).toHaveText("The compiled model was not shown to reproduce this run's stored trajectories, so it is not run: 3 of 69 stored points differ beyond the tolerance (invented for this test).")
    const card = page.getByTestId('card').first()
    await expect(card.getByTestId('legend')).toContainText('as fitted, stored trajectories')
    await expect(card.locator('path.fitted')).toHaveAttribute('d', /^M.+L/)
    await expect(page.getByText(LABEL)).toHaveCount(0)
    const knobs = page.getByTestId('knobs')
    await expect(knobs.getByRole('tab')).toHaveCount(0)
    await expect(knobs).toContainText('No knobs')
    await expect(page.getByTestId('engine-status')).toHaveText('stored trajectories')
    // the band draws the stored fit
    await page.getByTestId('net-toggle').click()
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    await expect(page.getByTestId('net-legend')).toContainText('as fitted, stored trajectories')
    await expect(page.getByTestId('net-legend')).not.toContainText('your change')
  })

  test('the snapshot’s change points mark the stored fit; measured values are searched here', async ({ page, go }) => {
    await patchParity(page, (p) => Object.assign(p, { reproduces: false, n_failed: 3, reason: '3 of 69 stored points differ beyond the tolerance (invented for this test)' }))
    await go(`${MODEL}?cp=1`)
    await answered(page)
    await expect(page.getByTestId('engine-status')).toHaveText('stored trajectories')
    const card = page.getByTestId('card').first()
    await expect(card.locator('h3')).toHaveText('S5 phospho')
    // engine/changepoints.json: X_P10001_S_5 changes at t = 5 and 60 of its stored times
    const times = (curve: string) => card.locator(`[data-testid=cp-mark][data-curve=${curve}]`).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-t'))))
    await expect.poll(() => times('fitted')).toEqual([5, 60])
    expect(await times('changed')).toEqual([])
    expect((await times('measured')).length).toBeGreaterThan(0)
    await expect(page.getByTestId('cp-legend').locator('li')).toHaveText(['as fitted — change point (computed by the atlas, cpdust)', 'measured — change point (computed by the atlas, cpdust)'])
  })

  test('a browser without wasm SIMD shows the reason', async ({ page, go }) => {
    await page.addInitScript(() => {
      WebAssembly.validate = () => false
    })
    await go(MODEL)
    await answered(page)
    await expect(page.getByTestId('unavailable')).toHaveText('This browser cannot run the model: sbmlsim-core 0.106.0 needs WebAssembly fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4 or newer).')
    await expect(page.getByTestId('card').first().getByTestId('legend')).toContainText('as fitted, stored trajectories')
    await expect(page.getByTestId('knobs').getByRole('tab')).toHaveCount(0)
    // the Model card: parity reproduced, and this browser does not run the model; it never says the Explorer simulates it
    await page.getByTestId('model-card').click()
    const parity = page.getByTestId('model-card-drawer').getByTestId('card-parity')
    await expect(parity.getByTestId('parity-result')).toHaveText('the compiled model reproduces the run’s stored trajectories within the tolerance below')
    await expect(parity.getByTestId('parity-here')).toHaveText(
      'this browser does not run it, so the Explorer draws the run’s stored curves: This browser cannot run the model: sbmlsim-core 0.106.0 needs WebAssembly fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4 or newer)',
    )
    await expect(parity).not.toContainText('simulates')
  })

  // A browser with wasm SIMD whose worker does not start (Firefox before 114 has no module workers): the page keeps
  // its header and the stored curves, and says why, as for any model that does not run here.
  for (const [how, answer] of [
    ['is missing (HTTP 404)', { status: 404, contentType: 'text/plain', body: 'not found' }],
    ['fails as it starts', { status: 200, contentType: 'text/javascript', body: 'throw new Error("an invented failure of the worker")' }],
  ] as const)
    test(`an engine whose worker ${how} leaves the stored curves and says why`, async ({ page, go, pageErrors }) => {
      await page.route('**/wasm/sbmlsim/worker.mjs', (route) => route.fulfill(answer))
      await go(MODEL)
      await expect(page.getByTestId('unavailable')).toHaveText(/^This browser could not start the model's engine \(sbmlsim-core 0\.106\.0\), so it is not run: .+\.$/)
      await expect(page.locator('main h1')).toHaveText('run-open-1')
      await expect(page.getByTestId('failed')).toHaveCount(0)
      const card = page.getByTestId('card').first()
      await expect(card.getByTestId('legend')).toContainText('as fitted, stored trajectories')
      await expect(card.locator('path.fitted')).toHaveAttribute('d', /^M.+L/)
      await expect(page.getByTestId('knobs').getByRole('tab')).toHaveCount(0)
      await expect(page.getByTestId('knobs')).toContainText('No knobs')
      await expect(page.getByTestId('engine-status')).toHaveText('stored trajectories')
      // the browser's own report of the script it could not run is expected here; any other error still fails
      const expected = (e: string) => /worker\.mjs|status of 404|invented failure of the worker/.test(e)
      const rest = pageErrors.filter((e) => !expected(e))
      pageErrors.splice(0, pageErrors.length, ...rest)
    })

  test('a solver stop keeps the last good curve and names the time', async ({ page, go }) => {
    // 40 steps between outputs: enough for the fit and for D5, not for an inhibition that starts at t = 30 (the
    // solver is the same wasm in every browser, so it stops at the same time in each)
    await patchParity(page, (p) => (p.settings.maximum_num_steps = 40))
    await go(`${MODEL}?x=${x(['d5'])}`)
    const changed = page.getByTestId('card').first().locator('path.changed')
    await expect(changed).toHaveAttribute('d', /^M.+L/)
    const last = await changed.getAttribute('d')
    await expect(page.getByTestId('net-changes')).toHaveText('1 change')
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?x=${x(['inhibit', 'K10001', 1, 30, 60])}`)
    await expect(page.getByTestId('sim-failure')).toHaveText(/^The solver stopped at t = 30\.6 min: .+\. The dashed curve is your last change the solver finished\.$/)
    // the same curve (the note above the panels makes the cards a little shorter, so not the same pixels)
    const before = shape(last), after = shape(await changed.getAttribute('d'))
    expect(before.length).toBeGreaterThan(200)
    expect(after.length).toBe(before.length)
    after.forEach(([px, py], i) => {
      expect(px).toBe(before[i][0])
      expect(Math.abs(py - before[i][1])).toBeLessThan(0.02)
    })
    await expect(page.getByTestId('knobs').getByRole('tab')).toHaveCount(3)
  })
})

// A page that goes (another model) stops its load and its fitted simulation, and writes nothing after it went.
test.describe('a model left while it opens', () => {
  test.use({ serviceWorkers: 'block' })
  test('switching away at once leaves only the model switched to', async ({ page }, info) => {
    // the first model's compiled model arrives only once the page has gone to the second
    let release!: () => void
    const later = new Promise<void>((r) => (release = r))
    let held = false
    await page.route('**/data/runs/run-open-1/engine/model.wasm', async (route) => {
      held = true
      await later
      await route.continue()
    })
    await page.goto(`/${String(info.project.metadata.query ?? '')}#${MODEL}`)
    await expect.poll(() => held).toBe(true)
    await page.evaluate(() => (location.hash = '#/model/run-open-2'))
    await settled(page)
    await expect(page.locator('main h1')).toHaveText('run-open-2')
    await answered(page)
    const drawn = await page.getByTestId('curves').getAttribute('data-drawn')
    release()
    // the first page's load ends with the page gone: nothing of it is drawn, and no error is said
    await page.waitForResponse('**/data/runs/run-open-1/engine/model.wasm')
    await frames(page)
    await expect(page.locator('main h1')).toHaveText('run-open-2')
    await expect(page.getByTestId('engine-status')).toHaveText(/simulated by the atlas/)
    expect(await page.getByTestId('curves').getAttribute('data-drawn')).toBe(drawn)
    await expect(page.getByTestId('unavailable')).toHaveCount(0)
  })
})

// The knobs panel: Experiments, Parameters and Changes in one row layout; the reference fixture's kinase is K10001.
test.describe('the knobs', () => {
  const link = (page: Page) => decodeURIComponent(new URL(page.url()).hash)

  test('inhibit K10001 80 % changes the curves and the band; Changes lists it', async ({ page, go }) => {
    await go(`${MODEL}?net=open`)
    await answered(page)
    const knobs = page.getByTestId('knobs')
    await expect(knobs.getByRole('tab', { name: 'Experiments' })).toHaveAttribute('aria-selected', 'true')
    await expect(status(page, 'inhibit:K10001')).toHaveText('no change')
    const card = page.getByTestId('card').first()
    await expect(card.getByTestId('distance')).toHaveText(/^distance [0-9.]+$/)
    await knobs.getByRole('slider', { name: 'Inhibit K10001' }).fill('80')
    await expect(status(page, 'inhibit:K10001')).toHaveText('80 %')
    await expect.poll(() => link(page)).toContain('x=[["inhibit","K10001",0.8]]')
    // the curves: your change drawn and named
    await expect(card.getByTestId('legend')).toContainText(`your change, ${LABEL}`)
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M.+L/)
    // the band: one change, and a halo on a node it moves
    await expect(page.getByTestId('net-changes')).toHaveText('1 change')
    await expect(page.locator('[data-testid=net-cascade] .net-halo[visibility=visible]').first()).toBeAttached()
    // the distance chip: as fitted → your change, computed by the atlas
    await expect(card.getByTestId('distance')).toHaveText(/^distance [0-9.]+ → [0-9.]+$/)
    // one phrase for the distance to measured, on the card as in Changes, the model switcher and Study
    expect(await card.getByTestId('distance').getAttribute('title')).toContain(DISTANCE_WORDS)
    // Changes lists it, with the distance per entity and in total
    await knobs.getByRole('tab', { name: /^Changes/ }).click()
    await expect(knobs.getByTestId('change-text')).toHaveText(['Inhibit K10001 · 80 %'])
    const total = knobs.getByTestId('distance-total')
    await expect(total).toContainText('all 7 entities')
    await expect(total.locator('td').nth(2)).toHaveText('76')
    // an entity with a measured value left out says so in its row, not only in its title
    for (const row of await knobs.getByTestId('distances').locator('tbody tr').all()) {
      const left = ((await row.getAttribute('title')) ?? '').match(/^\d+/)?.[0]
      await expect(row.locator('td').nth(2)).toHaveText(left ? new RegExp(`^\\d+ · ${left} left out$`) : /^\d+$/)
    }
    await expect(knobs.getByTestId('distance-words')).toContainText(DISTANCE_WORDS)
    await expect(knobs.getByRole('button', { name: 'Copy link' })).toBeEnabled()
    // the sliders say their value, and what each control opens is named
    const grp = knobs.locator('section.grp').first()
    await knobs.getByRole('tab', { name: /Parameters/ }).click()
    const slider = knobs.getByRole('slider').first()
    await expect(slider).toHaveAttribute('aria-valuetext', /^[0-9.e+-]+, /)
    const head = grp.locator('button.grp-h')
    if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
    await expect(knobs.locator(`[id="${await head.getAttribute('aria-controls')}"]`)).toBeVisible()
    await knobs.getByRole('tab', { name: /Inhibit|Experiments/ }).first().click()
    const more = knobs.getByRole('button', { name: /^Options of / }).first()
    await more.click()
    await expect(knobs.locator(`[id="${await more.getAttribute('aria-controls')}"]`)).toBeVisible()
  })

  // the curve is simulated again for the value let go (the spec sets no time for it: no bound in ms here)
  test('a parameter drag re-simulates after the last input', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('tab', { name: 'Parameters' }).click()
    const slider = knobs.getByRole('slider', { name: 'Dp_i[P10001_S_5]' })
    // no status is cut: a long one wraps
    const cut = await knobs.getByTestId('knob-status').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
    expect(cut).toEqual([])
    await expect(knobs.locator('[data-row="param:E_i[T10001]"]').getByTestId('knob-status')).toHaveText('not used by the model')
    await slider.scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      const w = window as unknown as { drag: { input: number[]; drawn: number[] } }
      w.drag = { input: [], drawn: [] }
      document.addEventListener('input', (e) => (e.target as Element).matches('[data-testid=knobs] input[type=range]') && w.drag.input.push(performance.now()), true)
      new MutationObserver(() => w.drag.drawn.push(performance.now())).observe(document.querySelector('[data-testid=card] path.changed')!, { attributes: true, attributeFilter: ['d'] })
    })
    // from the fitted value (the ◆) leftwards in small steps, the button held
    const b = (await slider.boundingBox())!
    const at = b.x + 8 + ((b.width - 16) * Number(await slider.inputValue())) / 1000, y = b.y + b.height / 2
    await page.mouse.move(at, y)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(at - 6 * i, y)
      await page.waitForTimeout(40)
    }
    await page.mouse.up()
    await expect.poll(() => link(page)).toContain('["set","Dp_P10001_S_5",')
    const drag = () => page.evaluate(() => (window as unknown as { drag: { input: number[]; drawn: number[] } }).drag)
    // a curve drawn after the last input, as the page timed both
    await expect.poll(async () => {
      const t = await drag()
      return t.drawn.some((d) => d >= t.input.at(-1)!)
    }, { message: 'a curve drawn after the last input' }).toBe(true)
    expect((await drag()).input.length).toBeGreaterThan(3)
  })

  test('reset all restores the fitted curves', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const card = page.getByTestId('card').first()
    const asFitted = await card.locator('path.fitted').getAttribute('d')
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('slider', { name: 'Inhibit K10001' }).fill('80')
    await knobs.getByRole('slider', { name: 'Knock down GENEP1' }).fill('50')
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M.+L/)
    await expect(page.getByTestId('net-changes')).toHaveText('2 changes')
    await knobs.getByRole('tab', { name: /^Changes/ }).click()
    await expect(knobs.getByTestId('change-text')).toHaveText(['Inhibit K10001 · 80 %', 'Knock down GENEP1 · 50 %'])
    // reset one, then all
    await knobs.getByRole('button', { name: 'Reset: Knock down GENEP1 · 50 %' }).click()
    await expect(knobs.getByTestId('change-text')).toHaveText(['Inhibit K10001 · 80 %'])
    await knobs.getByRole('button', { name: 'Reset all' }).click()
    await expect(page).not.toHaveURL(/x=/)
    await expect(knobs.getByTestId('change-text')).toHaveCount(0)
    await expect(page.getByTestId('net-changes')).toHaveText('no change')
    await expect(card.getByTestId('legend')).not.toContainText('your change')
    await expect(card.locator('path.changed')).toHaveAttribute('d', '')
    await expect(card.locator('path.fitted')).toHaveAttribute('d', asFitted!)
    await knobs.getByRole('tab', { name: 'Experiments' }).click()
    await expect(status(page, 'inhibit:K10001')).toHaveText('no change')
  })

  test('dose response draws four labelled lines, no 0 % line, and no label on another or on the playhead', async ({ page, go }) => {
    await go(`${MODEL}?x=${x(['inhibit', 'K10001', 0.8])}`)
    await answered(page)
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('button', { name: 'Options of Inhibit K10001' }).click()
    const options = knobs.getByTestId('knob-options')
    await expect(options).toContainText('Time window')
    // the boxes show the run's own window, 0 to its end, until one is typed
    const from = options.getByRole('spinbutton', { name: 'Inhibit K10001: from t' })
    const to = options.getByRole('spinbutton', { name: 'Inhibit K10001: to t' })
    await expect(from).toHaveAttribute('placeholder', '0')
    await expect(to).toHaveAttribute('placeholder', '240')
    // an entry the model cannot take is refused in words, and the box goes back
    await to.fill('0')
    await to.blur()
    await expect(options.getByTestId('window-refused')).toHaveText('Not taken: the window must end after it starts.')
    await expect(to).toHaveValue('')
    expect(link(page)).toContain('x=[["inhibit","K10001",0.8]]')
    await options.getByRole('switch', { name: 'Dose response' }).click()
    await expect.poll(() => link(page)).toContain('x=[["dose",["inhibit","K10001",0.8]]]')
    await expect(status(page, 'inhibit:K10001')).toHaveText('80 %, dose')
    const card = page.getByTestId('card').first()
    // dose 0 % is the model as fitted: not drawn, and the legend says so
    await expect(card.locator('path.dose')).toHaveCount(4)
    expect(await card.locator('path.dose').evaluateAll((els) => els.map((e) => e.getAttribute('data-pct')))).toEqual(['25', '50', '75', '100'])
    for (const p of await card.locator('path.dose').all()) await expect(p).toHaveAttribute('d', /^M.+L/)
    // named by their row: that row alone on the model as fitted
    await expect(card.getByTestId('legend')).toContainText('dose response of K10001 inhibited alone on the model as fitted')
    await expect(card.getByTestId('legend')).toContainText('dose 0 % is the model as fitted')
    expect(await card.locator('path.dose title').allTextContents()).toEqual([25, 50, 75, 100].map((p) => `K10001 inhibited, dose ${p} %`))
    // the row's own fraction is still your change
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M.+L/)
    // on every card: each dose named by a label (shared where lines end together), no two labels overlapping, none on
    // the playhead
    const cards = await page.getByTestId('card').all()
    expect(cards.length).toBeGreaterThan(0)
    for (const c of cards) {
      await expect(c.locator('path.dose')).toHaveCount(4)
      const boxes = await c.getByTestId('dose-label').evaluateAll((els) => els.map((e) => {
        const r = e.getBoundingClientRect()
        return { text: e.textContent ?? '', l: r.left, r: r.right, t: r.top, b: r.bottom }
      }))
      const named = boxes.flatMap((b) => {
        const m = /^(\d+)(?:–(\d+))? %/.exec(b.text) ?? /^([\d, ]+) %/.exec(b.text)
        if (!m) return []
        if (m[2]) return [25, 50, 75, 100].filter((p) => p >= +m[1] && p <= +m[2])
        return m[1].split(', ').map(Number)
      })
      expect(named.sort((a, b) => a - b)).toEqual([25, 50, 75, 100])
      const head = await c.getByTestId('playhead').evaluate((e) => {
        const r = e.getBoundingClientRect()
        return { l: r.left - 1, r: r.right + 1, t: r.top, b: r.bottom, text: 'playhead' }
      })
      const meet = (a: typeof head, b: typeof head) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
      // and none on the time axis's row of labels ("240 min")
      const row = await c.getByTestId('x-tick').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).reduce((a, r) => ({ t: Math.min(a.t, r.top), b: Math.max(a.b, r.bottom) }), { t: Infinity, b: -Infinity }))
      for (const b of boxes) expect(b.b <= row.t + 0.5 || b.t >= row.b - 0.5, `${b.text} on the time axis's labels`).toBe(true)
      for (let i = 0; i < boxes.length; i++) {
        expect(meet(boxes[i], head), `${boxes[i].text} on the playhead`).toBe(false)
        for (let j = i + 1; j < boxes.length; j++) expect(meet(boxes[i], boxes[j]), `${boxes[i].text} on ${boxes[j].text}`).toBe(false)
      }
    }
  })

  test('the Δ tickbox turns the dose fan into change from as fitted and names the axis', async ({ page, go }) => {
    await go(`${MODEL}?x=${x(['dose', ['inhibit', 'K10001', 0.8]])}`)
    await answered(page)
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('button', { name: 'Options of Inhibit K10001' }).click()
    const options = knobs.getByTestId('knob-options')
    const dd = options.getByRole('checkbox', { name: 'Δ: each dose as its change from the model as fitted' })
    await expect(dd).toBeEnabled()
    await expect(dd).not.toBeChecked()
    await expect(options.locator('label.dd')).toHaveAttribute('title', 'Δ: each dose as its change from the model as fitted')
    await expect(options.locator('label.dd')).toContainText('Δ')
    const card = page.getByTestId('card').first()
    await expect(card.locator('path.dose')).toHaveCount(4)
    await dd.check()
    await expect.poll(() => link(page)).toContain('dd=1')
    // only the dose lines, as change from as fitted, which is the zero line; the axis says so, on the page's scale
    // (fold change by default), its words whole
    const axis = card.getByTestId('delta-axis')
    await expect(axis).toHaveText('Δ fold change from as fitted (computed by the atlas)')
    // (nothing clips it, and it fits its width: it wraps)
    expect(await axis.evaluate((e) => getComputedStyle(e).overflowX === 'visible' && e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= e.closest('article')!.getBoundingClientRect().right)).toBe(true)
    await expect(card.locator('path.dose')).toHaveCount(4)
    for (const p of await card.locator('path.dose').all()) await expect(p).toHaveAttribute('d', /^M.+L/)
    const zero = await card.getByTestId('zero-line').getAttribute('d')
    expect(new Set([...zero!.matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].map((m) => m[1])).size).toBe(1)
    await expect(card.getByTestId('legend')).toContainText('as change from as fitted')
    await expect(card.getByTestId('card-note')).toContainText('Δ view: only the dose response is drawn, as change from as fitted; your change, measured values and change points are not shown')
    // your change, the measured values and the distance (residuals) are not drawn
    await expect(card.locator('path.changed')).toHaveCount(0)
    await expect(card.locator('circle.meas')).toHaveCount(0)
    await expect(card.getByTestId('distance')).toHaveCount(0)
    // the labels never overlap here either
    const boxes = await card.getByTestId('dose-label').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ l: r.left, r: r.right, t: r.top, b: r.bottom })))
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]]
      expect(a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b).toBe(false)
    }
    // off again: the fan as it is
    await dd.uncheck()
    await expect.poll(() => link(page)).not.toContain('dd=1')
    await expect(card.locator('path.changed')).toHaveCount(1)
    // Δ is of the dose response: with it off, Δ cannot be ticked and leaves the link
    await dd.check()
    await expect.poll(() => link(page)).toContain('dd=1')
    await options.getByRole('switch', { name: 'Dose response' }).click()
    await expect.poll(() => link(page)).not.toContain('dd=1')
    await expect(dd).toBeDisabled()
    await expect(card.getByTestId('delta-axis')).toHaveCount(0)
  })

  test('the dose lines are not simulated again for a change elsewhere', async ({ page, go }) => {
    // every simulatePrepared job posted to a worker
    await page.addInitScript(() => {
      const w = window as unknown as { jobs: number[] }
      w.jobs = []
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (this: Worker, m: unknown, t?: Transferable[] | StructuredSerializeOptions) {
        if ((m as { type?: string } | null)?.type === 'simulatePrepared') w.jobs.push((m as { id: number }).id)
        return post.call(this, m, t as StructuredSerializeOptions)
      } as typeof post
    })
    const jobs = () => page.evaluate(() => (window as unknown as { jobs: number[] }).jobs.length)
    await go(`${MODEL}?x=${x(['dose', ['inhibit', 'K10001', 0.8]])}`)
    await answered(page)
    const card = page.getByTestId('card').first()
    await expect(card.locator('path.dose')).toHaveCount(4)
    for (const p of await card.locator('path.dose').all()) await expect(p).toHaveAttribute('d', /^M.+L/)
    const before = await card.locator('path.dose').evaluateAll((els) => els.map((e) => e.getAttribute('d')))
    // as fitted, your change and the four doses
    await expect.poll(jobs).toBe(6)
    // a parameter elsewhere: your change is simulated again, the dose lines (that row alone on the model as fitted) not
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('tab', { name: 'Parameters' }).click()
    const slider = knobs.getByRole('slider', { name: 'Dp_i[P10001_S_5]' })
    await slider.focus()
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => link(page)).toContain('"set","Dp_P10001_S_5"')
    await expect.poll(jobs).toBe(7)
    await page.waitForTimeout(500)
    expect(await jobs()).toBe(7)
    expect(await card.locator('path.dose').evaluateAll((els) => els.map((e) => e.getAttribute('d')))).toEqual(before)
    // the row's window: they are
    await knobs.getByRole('tab', { name: 'Experiments' }).click()
    await knobs.getByRole('button', { name: 'Options of Inhibit K10001' }).click()
    const to = knobs.getByTestId('knob-options').getByRole('spinbutton', { name: 'Inhibit K10001: to t' })
    await to.fill('120')
    await to.blur()
    await expect.poll(jobs).toBe(12)
  })

  test('no knob name is cut at the panel\'s 280 px: a long one wraps', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const split = page.getByTestId('split-knobs')
    await split.focus()
    await page.keyboard.press('Home')
    expect(Math.round((await box(page, 'knobs')).width)).toBe(280)
    const knobs = page.getByTestId('knobs')
    for (const tab of ['Experiments', 'Parameters']) {
      await knobs.getByRole('tab', { name: tab }).click()
      const names = knobs.locator('.krow .nm')
      expect(await names.count(), tab).toBeGreaterThan(0)
      // nothing clips a name, and it fits its column's width: a long one wraps
      const cut = await names.evaluateAll((els) => els.filter((e) => getComputedStyle(e).overflowX !== 'visible' || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
      expect(cut, tab).toEqual([])
    }
  })
})

test.describe('the knobs, with a slow solver', () => {
  test.use({ serviceWorkers: 'block' })

  test('an in-flight simulation is aborted by a newer one', async ({ page, go }) => {
    // every simulatePrepared job posted to a worker, and every job a worker answered, by id
    await page.addInitScript(() => {
      const w = window as unknown as { jobs: { posted: number[]; answered: number[] } }
      w.jobs = { posted: [], answered: [] }
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (this: Worker, m: unknown, t?: Transferable[] | StructuredSerializeOptions) {
        if ((m as { type?: string } | null)?.type === 'simulatePrepared') w.jobs.posted.push((m as { id: number }).id)
        return post.call(this, m, t as StructuredSerializeOptions)
      } as typeof post
      const add = Worker.prototype.addEventListener
      Worker.prototype.addEventListener = function (this: Worker, type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) {
        if (type !== 'message') return add.call(this, type, fn, o)
        return add.call(this, type, (e: Event) => {
          const d = (e as MessageEvent).data
          if (d?.type === 'result' || d?.type === 'error') w.jobs.answered.push(d.id)
          return typeof fn === 'function' ? fn.call(this, e) : fn.handleEvent(e)
        }, o)
      } as typeof add
    })
    // the solver held to small steps: each simulation takes about a second in a worker, so the older is still running
    // when the newer starts
    await patchParity(page, (p) => Object.assign(p.settings, { maximum_time_step: 2e-4, maximum_num_steps: 10_000_000 }))
    await go(MODEL)
    await answered(page)
    const card = page.getByTestId('card').first()
    // the scenario whose result the cards draw, each time it changes
    await page.evaluate(() => {
      const w = window as unknown as { drawn: string[] }
      w.drawn = []
      const curves = document.querySelector('[data-testid=curves]')!
      new MutationObserver(() => w.drawn.push(curves.getAttribute('data-drawn') ?? '')).observe(curves, { attributes: true, attributeFilter: ['data-drawn'] })
    })
    const jobs = () => page.evaluate(() => (window as unknown as { jobs: { posted: number[]; answered: number[] } }).jobs)
    const slider = page.getByTestId('knobs').getByRole('slider', { name: 'Inhibit K10001' })
    const before = (await jobs()).posted.length
    await slider.fill('100')
    await expect.poll(async () => (await jobs()).posted.length).toBeGreaterThan(before)
    const older = (await jobs()).posted.at(-1)!
    // the older is in a worker and not answered when the newer starts
    expect((await jobs()).answered).not.toContain(older)
    await slider.fill('30')
    await expect(page.getByTestId('curves')).toHaveAttribute('data-drawn', '[["inhibit","K10001",0.3]]')
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M.+L/)
    // every job answered, the older's too (its result discarded)
    await expect.poll(async () => (await jobs()).answered).toContain(older)
    await expect.poll(async () => { const j = await jobs(); return j.posted.every((id) => j.answered.includes(id)) }).toBe(true)
    await page.waitForTimeout(200)
    const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn)
    expect(drawn, 'only the newer simulation is drawn').toEqual(['[["inhibit","K10001",0.3]]'])
    await expect(page.getByTestId('curves')).toHaveAttribute('data-drawn', '[["inhibit","K10001",0.3]]')
    await expect(status(page, 'inhibit:K10001')).toHaveText('30 %')
  })

  // The cards are the curves panel's height less its header. The header's line (the model's phase, derived, Similar,
  // the change points) wraps the same way while the model opens as once it runs, so the curves drawn when the engine
  // first answers are the ones kept, never resized a frame later ('reset all restores the fitted curves' reads them then)
  test('the curves keep their size when the model answers', async ({ page, go }) => {
    // from the first frame on: the model's phase, the header line's height and the first card's fitted curve, each time
    // one of them changes
    await page.addInitScript(() => {
      const w = window as unknown as { seen: { phase: string; line: number; d: string }[] }
      w.seen = []
      const look = () => {
        const line = document.querySelector('[data-testid=curves] .line')
        if (line) {
          const now = {
            phase: document.querySelector('[data-testid=engine-status]')?.textContent ?? '',
            line: line.getBoundingClientRect().height,
            d: document.querySelector('[data-testid=card] path.fitted')?.getAttribute('d') ?? '',
          }
          const last = w.seen.at(-1)
          if (!last || last.phase !== now.phase || last.line !== now.line || last.d !== now.d) w.seen.push(now)
        }
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    // each simulation about a second (as above): the model is seen opening for a while
    await patchParity(page, (p) => Object.assign(p.settings, { maximum_time_step: 2e-4, maximum_num_steps: 10_000_000 }))
    await go(MODEL)
    await answered(page)
    await expect(page.getByTestId('card').first().locator('path.fitted')).toHaveAttribute('d', /^M.+L/)
    // two frames on: a resize the page saw is drawn by then
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const seen = await page.evaluate(() => (window as unknown as { seen: { phase: string; line: number; d: string }[] }).seen)
    expect(seen.some((x) => x.phase === 'opening the model…'), 'the model was seen opening').toBe(true)
    expect(seen.some((x) => x.phase.startsWith('simulated by the atlas')), 'the model was seen running').toBe(true)
    expect(seen.some((x) => x.d !== ''), 'the fitted curve was seen').toBe(true)
    expect([...new Set(seen.map((x) => x.line))], 'one height of the header line, opening and running').toHaveLength(1)
    expect([...new Set(seen.map((x) => x.d).filter((d) => d !== ''))], 'one drawing of the fitted curve').toHaveLength(1)
  })

})

// Moved here from F4: the renderers in a real page.
test.describe('the network band', () => {
  test('applyFrame writes attributes only (a MutationObserver sees no childList change over 100 frames)', async ({ page, go }) => {
    for (const style of ['cascade', 'sbgn']) {
      await go(`${MODEL}?net=open&style=${style}&x=${KNOCKOUT}`)
      await expect(page.getByTestId(`net-${style}`)).toBeVisible()
      await expect(page.getByTestId('net-changes')).toHaveText('1 change')
      await expect(page.locator(`[data-testid=net-${style}] .net-halo[visibility=visible]`).first()).toBeAttached()
      const counts = await page.evaluate(async (s) => {
        const svg = document.querySelector(`[data-testid=net-${s}] svg`)!
        const input = document.querySelector<HTMLInputElement>('[data-testid=scrubber]')!
        const seen: Record<string, number> = { childList: 0, attributes: 0, characterData: 0 }
        const mo = new MutationObserver((rs) => rs.forEach((r) => seen[r.type]++))
        mo.observe(svg, { subtree: true, childList: true, attributes: true, characterData: true })
        const lo = Number(input.min), hi = Number(input.max)
        for (let i = 0; i < 100; i++) {
          input.value = String(lo + ((hi - lo) * (i % 50)) / 49)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise((r) => requestAnimationFrame(r))
        }
        await new Promise((r) => setTimeout(r, 50))
        mo.disconnect()
        return seen
      }, style)
      expect(counts.childList, style).toBe(0)
      expect(counts.characterData, style).toBe(0)
      expect(counts.attributes, style).toBeGreaterThan(100)
    }
  })

  test('cascade is the default and SBGN switches; the URL keeps style', async ({ page, go }) => {
    await go(`${MODEL}?net=open`)
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    await page.getByTestId('net-band').getByRole('button', { name: 'SBGN' }).click()
    await expect(page.getByTestId('net-sbgn')).toBeVisible()
    await expect(page.getByTestId('net-cascade')).toHaveCount(0)
    await expect(page).toHaveURL(/[?&]style=sbgn/)
    await page.reload()
    await settled(page)
    await expect(page.getByTestId('net-sbgn')).toBeVisible()
    await page.getByTestId('net-band').getByRole('button', { name: 'Cascade' }).click()
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    await expect(page).not.toHaveURL(/style=/)
  })

  test('a changed node shows a halo and a triangle, and its number only on hover', async ({ page, go }) => {
    await go(`${MODEL}?net=open&x=${KNOCKOUT}`)
    await expect(page.getByTestId('net-legend')).toContainText('your change')
    const node = page.locator('[data-testid=net-cascade] g.net-node[aria-label="P10001 S_5, site"]')
    const id = await node.getAttribute('id')
    await expect(page.locator(`[id="${id}-halo"]`)).toHaveAttribute('visibility', 'visible')
    await expect(page.locator(`[id="${id}-halo"]`)).toHaveAttribute('data-dir', 'down')
    await expect(page.locator(`[id="${id}-down"]`)).toHaveAttribute('visibility', 'visible')
    await expect(page.locator(`[id="${id}-up"]`)).toHaveAttribute('visibility', 'hidden')
    // no number on the tile: only its label
    expect(await node.locator('text').allTextContents()).toEqual(['P10001 S_5'])
    await expect(page.getByTestId('net-node-card')).toHaveCount(0)
    await node.hover()
    const card = page.getByTestId('net-node-card')
    await expect(card).toContainText('as fitted')
    await expect(card).toContainText('your change')
    await expect(card.getByRole('img', { name: 'lower than as fitted' })).toBeVisible()
  })

  test('edge hover shows weight and evidence, or says there is none', async ({ page, go }) => {
    for (const style of ['cascade', 'sbgn']) {
      await go(`${MODEL}?net=open&style=${style}`)
      const hit = page.locator(`[data-testid=net-${style}] path.net-hit`).first()
      // the first leg of the edge: kinase → site edges share a channel further on
      const at = await hit.evaluate((p: SVGPathElement) => {
        const q = p.getPointAtLength(4)
        const m = p.getScreenCTM()!
        return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f }
      })
      await page.mouse.move(at.x, at.y)
      const card = page.getByTestId('net-edge-card')
      await expect(card).toContainText('weight')
      await expect(card).toContainText('a model parameter, not a fold change: the same on both scales')
      await expect(card).toContainText('no evidence row in this snapshot')
      // the card is whole, and in the window (placed there, the band's scrolling body never cuts it)
      const c = (await card.boundingBox())!
      expect(await card.evaluate((e) => e.scrollHeight <= e.clientHeight + 1), style).toBe(true)
      expect(c.y, style).toBeGreaterThanOrEqual(-1)
      expect(c.y + c.height, style).toBeLessThanOrEqual(await page.evaluate(() => innerHeight) + 1)
    }
  })

  test('midnight keeps the same node positions as slate', async ({ page, go }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    for (const style of ['cascade', 'sbgn']) {
      await go(`${MODEL}?net=open&style=${style}`)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      const boxes = () => page.locator(`[data-testid=net-${style}] g.net-node`).evaluateAll((gs) => {
        const svg = (gs[0] as SVGGraphicsElement).ownerSVGElement!.getBoundingClientRect()
        return gs.map((g) => {
          const r = g.getBoundingClientRect()
          return [g.getAttribute('aria-label'), r.x - svg.x, r.y - svg.y, r.width, r.height]
        })
      })
      const slate = await boxes()
      expect(slate.length).toBe(11)
      await page.getByRole('button', { name: 'Switch to dark theme' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      expect(await boxes(), style).toEqual(slate)
      await page.getByRole('button', { name: 'Switch to light theme' }).click()
    }
  })
})

test('export downloads the cards’ curves as CSV, each column named in words with its scale', async ({ page, go }) => {
  // on log2 fold change (the option): the solver's noise has no log2
  await go(`${MODEL}?scale=log2&x=${KNOCKOUT}`)
  const card = page.getByTestId('card').first()
  await expect(card.locator('path.changed')).toHaveAttribute('d', /^M/)
  // the knockout drives the site's amount to the solver's noise: no log2 is drawn from there, and the card says so
  await expect(card.getByTestId('card-note')).toContainText(/your change is at or below the solver's tolerance \(atol 1e-8\) (from t ≈ [0-9.]+ min on|from t ≈ [0-9.]+ to [0-9.]+ min|at t ≈ [0-9.]+ min)( and .+)?: no log2 drawn there/)
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()])
  expect(csv.suggestedFilename()).toBe('run-open-1-P10001-curves.csv')
  const text = readFileSync(await csv.path(), 'utf8')
  const lines = text.trimEnd().split('\n')
  expect(lines[0]).toBe('# chronosptm atlas export: curves of GENEP1, model run-open-1')
  expect(lines[1]).toMatch(/^# INVENTED DATA: /)
  expect(text).toContain('# empty field = no value at this time (missing, or not sampled); never zero')
  // nothing else is drawn on the cards: no line says what is not in the file
  expect(text).not.toContain('not in this file')
  // the files the values are from, each with the sha256 atlas.json lists for it; only those (no derived curve is drawn)
  const listed = new Map((JSON.parse(readFileSync('dist/data/atlas.json', 'utf8')) as { files: { path: string; sha256: string }[] }).files.map((f) => [f.path, f.sha256]))
  const files = lines.flatMap((l) => l.match(/^# file (\S+) sha256 ([0-9a-f]{64})$/)?.slice(1, 3).join(' ') ?? [])
  expect(files.length).toBeGreaterThan(0)
  for (const f of files) expect(`${f.split(' ')[0]} ${listed.get(f.split(' ')[0])}`).toBe(f)
  const paths = files.map((f) => f.split(' ')[0])
  expect(paths).toContain('export/measurements.parquet')
  expect(paths).not.toContain('derived/curves.parquet')
  expect(paths).not.toContain('derived/sources.json')
  const header = lines.find((l) => l.startsWith('time (min),'))!
  const log2 = 'log2 of fold change over t = 0, computed by the atlas'
  for (const name of ['GENEP1 S5 phospho · measured, replicate r1 · log2 fold change', `GENEP1 S5 phospho · as fitted, ${LABEL} · ${log2}`, `GENEP1 Protein · as fitted, ${LABEL} · ${log2}`])
    expect(header).toContain(`"${name}"`)
  expect(header).toMatch(new RegExp(`"GENEP1 S5 phospho · your change, simulated by the atlas \\(sbmlsim-core 0\\.106\\.0\\) · ${log2} · empty (from t ≈ [0-9.]+ min on|from t ≈ [0-9.]+ to [0-9.]+ min|at t ≈ [0-9.]+ min)[^"]*: at or below the solver's tolerance \\(atol 1e-8\\)"`))
  const rows = lines.slice(lines.indexOf(header) + 1)
  expect(rows.length).toBeGreaterThan(200)
  for (const row of rows) expect(row).toMatch(/^[0-9.e+-]+(,[0-9.e+-]*)+$/)
})

test('the CSV says the similar curves and the change points drawn are not in it, and names the derived files only with a derived curve', async ({ page, go }) => {
  await go(`${MODEL}?sim=5&cp=1&derived=1`)
  await answered(page)
  const card = page.getByTestId('card').first()
  await expect(card.getByTestId('sim-line').first()).toBeVisible()
  await expect(card.locator('[data-testid=cp-mark]').first()).toBeAttached()
  await expect(card.getByTestId('legend')).toContainText('derived (ptmcurve)')
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()])
  const text = readFileSync(await csv.path(), 'utf8')
  const lines = text.trimEnd().split('\n')
  expect(lines[1]).toBe('# not in this file: the similar curves (Similar: top k) and the change points (computed by the atlas, cpdust) drawn on the cards')
  expect(text).toMatch(/^# file derived\/curves\.parquet sha256 [0-9a-f]{64}$/m)
  expect(text).toMatch(/^# file derived\/sources\.json sha256 [0-9a-f]{64}$/m)
})

test('the scale control at the foot of the knobs panel switches the cards, the band’s hover card and the CSV', async ({ page, go }) => {
  await go(`${MODEL}?net=open&x=${KNOCKOUT}`)
  await answered(page)
  const link = () => decodeURIComponent(new URL(page.url()).hash)
  const foot = page.getByTestId('scale')
  const fc = foot.getByRole('button', { name: 'Fold change', exact: true }), lg = foot.getByRole('button', { name: 'log2 fold change', exact: true })
  // fold change by default, left out of the link; at the foot of the knobs panel
  await expect(fc).toHaveAttribute('aria-pressed', 'true')
  await expect(lg).toHaveAttribute('aria-pressed', 'false')
  expect(link()).not.toContain('scale=')
  const f = await box(page, 'scale'), k = await box(page, 'knobs')
  expect(Math.abs(f.y + f.height - (k.y + k.height))).toBeLessThan(2)
  const card = page.getByTestId('card').first()
  await expect(card.locator('path.changed')).toHaveAttribute('d', /^M/)
  // the cards: measured log2 values drawn as 2^value, named so; the solver's noise drawn as it is (no gap), said once
  await expect(card.locator('header .scale')).toHaveText('fold change over t = 0')
  await expect(card.getByTestId('legend')).toContainText('measured, as fold change from its log2 values (computed by the atlas)')
  await expect(card.getByText(/no log2 drawn there/)).toHaveCount(0)
  await expect(card.getByTestId('card-note')).toContainText("values at the solver's floor (≤ atol 1e-8) are drawn as they are, not as measured values")
  const fcPath = await card.locator('path.changed').getAttribute('d')
  const chip = await card.getByTestId('distance').textContent()
  // the band: its hover card's numbers on fold change, named so
  await expect(page.getByTestId('net-scale')).toHaveText('on fold change')
  const node = page.locator('[data-testid=net-cascade] g.net-node[aria-label="P10001 S_5, site"]')
  const hover = page.getByTestId('net-node-card')
  await node.hover()
  await expect(hover.getByTestId('net-card-scale')).toHaveText('fold change over t = 0')
  // the knocked-out site at the run's end: at the solver's floor, never its digits; ▼ from the engine's amounts
  const changeRow = hover.locator('tr', { hasText: 'your change' })
  await expect(changeRow.locator('td.num')).toHaveText("at the solver's floor (≤ atol 1e-8)▼")
  await expect(changeRow.getByRole('img', { name: 'lower than as fitted' })).toBeVisible()
  // its "(≤ atol 1e-8)" is never broken over two lines
  expect(await changeRow.locator('.nb').evaluate((e) => e.getClientRects().length)).toBe(1)
  const fcRows = await hover.locator('td.num').allTextContents()
  expect(fcRows.length).toBeGreaterThan(1)
  // the measured values nearest in time: one row each, naming its kind, replicate and time, with the number the card
  // draws for it (its circle's title), on the same scale and under the same label
  const measuredRows = async () =>
    hover.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')).filter(([l]) => l.startsWith('measured')))
  const sameAsCard = async (label: string) => {
    const rows = await measuredRows()
    expect(rows.length).toBeGreaterThan(0)
    const titles = await card.locator('circle.meas title').allTextContents()
    for (const [l, v] of rows) {
      const m = /^measured, (replicate \S+), ([0-9.]+) min$/.exec(l)
      expect(m, l).not.toBeNull()
      expect(v).toMatch(/^-?[0-9.e+-]+$/)
      expect(titles).toContain(`${label}, ${m![1]}: ${v} at ${m![2]} min`)
    }
  }
  await sameAsCard('measured, as fold change from its log2 values (computed by the atlas)')
  await expect(hover.getByTestId('net-card-measured')).toHaveText('measured, as fold change from its log2 values (computed by the atlas)')
  await page.mouse.move(1, 1)
  // the CSV: on fold change, named so
  const header = async () => {
    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()])
    const text = readFileSync(await csv.path(), 'utf8')
    return { text, header: text.split('\n').find((l) => l.startsWith('time (min),'))! }
  }
  const one = await header()
  for (const name of ['GENEP1 S5 phospho · measured, as fold change from its log2 values (computed by the atlas), replicate r1 · fold change over t = 0', `GENEP1 S5 phospho · as fitted, ${LABEL} · fold change over t = 0`])
    expect(one.header).toContain(`"${name}"`)
  // your change keeps its numbers at the solver's floor, and its column names the floor
  expect(one.header).toMatch(new RegExp(`"GENEP1 S5 phospho · your change, simulated by the atlas \\(sbmlsim-core 0\\.106\\.0\\) · fold change over t = 0 · at the solver's floor \\(≤ atol 1e-8\\) (from t ≈ [0-9.]+ min on|from t ≈ [0-9.]+ to [0-9.]+ min|at t ≈ [0-9.]+ min)[^"]*, kept as it is"`))
  expect(one.text).toContain('fold change from the measured log2 values')
  // log2 fold change: in the link, the cards, the band's hover card and the CSV
  await lg.click()
  await expect.poll(link).toContain('scale=log2')
  await expect(lg).toHaveAttribute('aria-pressed', 'true')
  await expect(card.locator('header .scale')).toHaveText('log2 fold change')
  await expect(card.getByTestId('legend')).not.toContainText('as fold change from its log2 values')
  await expect(card.getByTestId('card-note')).toContainText(/your change is at or below the solver's tolerance \(atol 1e-8\) .*: no log2 drawn there/)
  expect(await card.locator('path.changed').getAttribute('d')).not.toBe(fcPath)
  // the distance stays on its own comparison scale
  await expect(card.getByTestId('distance')).toHaveText(chip!)
  await expect(page.getByTestId('net-scale')).toHaveText('on log2 fold change (computed by the atlas)')
  await node.hover()
  await expect(hover.getByTestId('net-card-scale')).toHaveText('log2 of fold change over t = 0, computed by the atlas')
  await expect.poll(() => hover.locator('td.num').allTextContents()).not.toEqual(fcRows)
  await expect(changeRow.locator('td.num')).toHaveText("no log2: at or below the solver's tolerance (atol 1e-8)▼")
  // the measured values as stored (log2 fold change): the plain label, no line about it
  await sameAsCard('measured')
  await expect(hover.getByTestId('net-card-measured')).toHaveCount(0)
  // a node with no measured value says so, never 0
  await page.locator('[data-testid=net-cascade] g.net-node[aria-label^="K10001"]').hover()
  await expect(hover.locator('tr', { hasText: 'measured' }).locator('td.num')).toHaveText('no measured value')
  await page.mouse.move(1, 1)
  const two = await header()
  for (const name of ['GENEP1 S5 phospho · measured, replicate r1 · log2 fold change', `GENEP1 S5 phospho · as fitted, ${LABEL} · log2 of fold change over t = 0, computed by the atlas`])
    expect(two.header).toContain(`"${name}"`)
  // back to fold change: it leaves the link
  await fc.click()
  await expect.poll(link).not.toContain('scale=')
  await expect(card.locator('header .scale')).toHaveText('fold change over t = 0')
})

// A node with many measured values at the nearest time, in a band at its least height (160 px): its hover card is never
// cut, by the band's scrolling body or by its own edge. It is placed in the window, beside the node, so it shows every
// row where the window has room, and else the rows that fit, whole, and how many more, keeping the line that names how
// the atlas put the values on the page's scale. The study's measured values of P10001 S_5 get invented replicates in
// invented conditions, sealed into atlas.json as a snapshot holding them would be.
test.describe('a node card with many measured values', () => {
  test.use({ serviceWorkers: 'block' })
  const withReplicates = async (page: Page, conditions: string[], replicates: number) => {
    const { parquetReadObjects } = await import('hyparquet')
    const { parquetWriteBuffer } = await import('hyparquet-writer')
    const { decompress } = await import('fzstd')
    const raw = readFileSync('dist/data/export/measurements.parquet')
    const rows = (await parquetReadObjects({ file: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer, compressors: { ZSTD: (b: Uint8Array) => decompress(b) } })) as Record<string, unknown>[]
    const site = 'P10001-S-5-phospho'
    const all: Record<string, unknown>[] = rows.flatMap((r) => r.entity_id !== site ? [r] : r.replicate !== 'r1' ? [] :
      conditions.flatMap((condition, c) => Array.from({ length: replicates }, (_, k) => ({ ...r, condition, replicate: `r${k + 1}`, value: (r.value as number) + 0.01 * (replicates * c + k) }))))
    const col = (name: string, type: 'STRING' | 'INT64' | 'DOUBLE') => ({ name, type, data: all.map((r) => (r[name] === null || r[name] === undefined ? null : type === 'INT64' ? BigInt(r[name] as number) : r[name])) })
    const S = 'STRING' as const, D = 'DOUBLE' as const
    const body = Buffer.from(parquetWriteBuffer({ columnData: [col('entity_id', S), col('entity_kind', S), col('study_key', S), col('condition', S), col('replicate', S), col('time', D), col('time_unit', S), col('value', D), col('value_type', S), col('baseline_time', D), col('baseline_method', S), col('sigma', D), col('sigma_reason', S), col('error', D), col('error_type', S), col('n', 'INT64'), col('uniprot_id', S), col('gene', S)] }))
    await page.route('**/data/atlas.json', async (route) => {
      const res = await route.fetch()
      const a = await res.json()
      Object.assign(a.files.find((f: { path: string }) => f.path === 'export/measurements.parquet'), { sha256: createHash('sha256').update(body).digest('hex'), bytes: body.byteLength })
      await route.fulfill({ response: res, body: JSON.stringify(a) })
    })
    await page.route('**/data/export/measurements.parquet', (route) => route.fulfill({ status: 200, body }))
    await page.addInitScript(() => localStorage.setItem('atlas.panels', JSON.stringify({ bandHeight: 160, knobsWidth: 330 })))
  }
  const hovered = async (page: Page, go: (path: string) => Promise<void>) => {
    await go(`${MODEL}?net=open&t=30`)
    await answered(page)
    expect(Math.round((await box(page, 'net-band')).height)).toBe(160)
    await page.locator('[data-testid=net-cascade] g.net-node[aria-label="P10001 S_5, site"]').hover()
    return page.getByTestId('net-node-card')
  }
  /** nothing of the card is cut: its content within its box, every row, "N more" and the label line whole inside it,
   *  and the card inside the window */
  const whole = (card: Locator) => card.evaluate((el) => {
    const r = el.getBoundingClientRect(), pad = parseFloat(getComputedStyle(el).paddingBottom)
    const inside = [...el.querySelectorAll('tbody tr, [data-testid=net-card-more], [data-testid=net-card-measured]')].every((e) => e.getBoundingClientRect().bottom <= r.bottom - pad + 0.5)
    return { fits: el.scrollHeight <= el.clientHeight + 0.5, inside, inWindow: r.top >= -0.5 && r.bottom <= innerHeight + 0.5 }
  })
  const LABEL_LINE = 'measured, as fold change from its log2 values (computed by the atlas)'

  test('three replicates in two conditions, in a 160 px band: every row and the label line, nothing cut by the band', async ({ page, go }) => {
    await withReplicates(page, ['A', 'B'], 3)
    const card = await hovered(page, go)
    // as fitted, then the six measured values at 30 min, each named
    await expect(card.locator('tbody tr')).toHaveCount(7)
    await expect(card.getByTestId('net-card-more')).toHaveCount(0)
    await expect(card.locator('tbody tr').nth(1).locator('td').first()).toHaveText('measured, condition A, replicate r1, 30 min')
    await expect(card.locator('tbody tr').nth(6).locator('td').first()).toHaveText('measured, condition B, replicate r3, 30 min')
    await expect(card.getByTestId('net-card-measured')).toHaveText(LABEL_LINE)
    expect(await whole(card)).toEqual({ fits: true, inside: true, inWindow: true })
    // each number on one line, however long the label beside it
    expect(await card.locator('td.num').evaluateAll((tds) => tds.map((td) => {
      const range = document.createRange()
      range.selectNodeContents(td)
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
    }))).toEqual(Array(7).fill(1))
    // it reaches past the band's foot: the band's scrolling body does not cut it
    const band = await box(page, 'net-scroll'), c = (await card.boundingBox())!
    expect(c.y + c.height).toBeGreaterThan(band.y + band.height)
    // and nothing covers its foot there (the card takes no pointer; it does for this probe only)
    expect(await card.evaluate((el) => {
      const r = el.getBoundingClientRect()
      el.style.pointerEvents = 'auto'
      const at = document.elementFromPoint(r.left + r.width / 2, r.bottom - 6)
      el.style.pointerEvents = ''
      return !!at && el.contains(at)
    })).toBe(true)
  })

  test('more than the window has room for: the rows that fit, "N more", and the label line, nothing cut', async ({ page, go }) => {
    await withReplicates(page, ['A', 'B', 'C'], 8)
    const card = await hovered(page, go)
    await expect(card.getByTestId('net-card-more')).toHaveText(/^\d+ more$/)
    const shown = await card.locator('tbody tr').count()
    expect(shown).toBeGreaterThan(1)
    await expect(card.getByTestId('net-card-more')).toHaveText(`${25 - shown} more`)
    await expect(card.getByTestId('net-card-measured')).toHaveText(LABEL_LINE)
    expect(await whole(card)).toEqual({ fits: true, inside: true, inWindow: true })
  })
})

// An edge with more evidence rows than the window has room for: the card shows those that fit, whole, and says how many
// more. The snapshot's network gets 40 invented rows for K10001 → P10001 S_5 (knobs.json then gives the kinase its
// network id), sealed into atlas.json as a snapshot holding them would be.
test.describe('an edge card with more evidence than fits', () => {
  test.use({ serviceWorkers: 'block' })
  test('ends with "N more" and cuts no row', async ({ page, go }) => {
    const { parquetReadObjects } = await import('hyparquet')
    const { parquetWriteBuffer } = await import('hyparquet-writer')
    const { decompress } = await import('fzstd')
    const raw = readFileSync('dist/data/network/edges.parquet')
    const rows = (await parquetReadObjects({ file: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer, compressors: { ZSTD: (b: Uint8Array) => decompress(b) } })) as Record<string, unknown>[]
    const more = Array.from({ length: 40 }, (_, i) => ({ ...rows[0], source_id: 'K10001', target_id: 'P10001-S-5-phospho', edge_type: 'kinase->site', reference: `PMID:0000${100 + i} (invented)` }))
    const all: Record<string, unknown>[] = [...rows, ...more]
    const col = (name: string, type: 'STRING' | 'INT64' | 'DOUBLE') => ({ name, type, data: all.map((r) => (r[name] === null || r[name] === undefined ? null : type === 'INT64' ? BigInt(r[name] as number) : r[name])) })
    const edges = Buffer.from(parquetWriteBuffer({ columnData: [col('network_key', 'STRING'), col('source_id', 'STRING'), col('target_id', 'STRING'), col('edge_type', 'STRING'), col('sign', 'INT64'), col('score', 'DOUBLE'), col('evidence_class', 'STRING'), col('source_db', 'STRING'), col('db_version', 'STRING'), col('reference', 'STRING'), col('licence', 'STRING')] }))
    const knobs = JSON.parse(readFileSync('dist/data/runs/run-open-1/engine/knobs.json', 'utf8'))
    knobs.species.find((x: { kind: string }) => x.kind === 'kinase').entity_id = 'K10001'
    const bodies = new Map([['network/edges.parquet', edges], ['runs/run-open-1/engine/knobs.json', Buffer.from(JSON.stringify(knobs))]])
    await page.route('**/data/atlas.json', async (route) => {
      const res = await route.fetch()
      const a = await res.json()
      for (const [path, body] of bodies) Object.assign(a.files.find((f: { path: string }) => f.path === path), { sha256: createHash('sha256').update(body).digest('hex'), bytes: body.byteLength })
      await route.fulfill({ response: res, body: JSON.stringify(a) })
    })
    for (const [path, body] of bodies) await page.route(`**/data/${path}`, (route) => route.fulfill({ status: 200, body }))
    await go(`${MODEL}?net=open`)
    await answered(page)
    // the edge, found by its card's heading (near its head: kinase → site edges share a channel from the kinase)
    const card = page.getByTestId('net-edge-card')
    const hits = page.locator('[data-testid=net-cascade] path.net-hit')
    for (let i = 0, n = await hits.count(); i < n; i++) {
      const at = await hits.nth(i).evaluate((p: SVGPathElement) => {
        const q = p.getPointAtLength(p.getTotalLength() - 10)
        const m = p.getScreenCTM()!
        return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f }
      })
      await page.mouse.move(at.x, at.y)
      if (/K10001 → P10001 S_5/.test((await card.locator('h5').textContent()) ?? '')) break
    }
    await expect(card.locator('h5')).toContainText('K10001 → P10001 S_5')
    const shown = card.getByTestId('edge-evidence')
    await expect(card.getByTestId('edge-more')).toHaveText(/^\d+ more$/)
    const n = await shown.count()
    await expect(card.getByTestId('edge-more')).toHaveText(`${40 - n} more`)
    expect(n).toBeLessThan(40)
    // every row shown is whole, and so is "N more": nothing is cut at the card's edge
    const c = (await card.boundingBox())!
    for (let i = 0; i < n; i++) expect((await shown.nth(i).boundingBox())!.y + (await shown.nth(i).boundingBox())!.height).toBeLessThanOrEqual(c.y + c.height)
    const m = (await card.getByTestId('edge-more').boundingBox())!
    expect(m.y + m.height).toBeLessThanOrEqual(c.y + c.height - 1)
    expect(await card.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true)
    // the card is placed in the window, never out of it (the band's scrolling body does not cut it)
    expect(c.y).toBeGreaterThanOrEqual(-1)
    expect(c.y + c.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight) + 1)
  })
})

// The transport at the foot: play and pause, the arrows between measured times, linear or log time, and `t` in the link.
test.describe('the transport', () => {
  const link = (page: Page) => decodeURIComponent(new URL(page.url()).hash)
  const time = (page: Page) => page.getByTestId('time').locator('b')
  const play = (page: Page) => page.getByTestId('play')
  const tickX = async (page: Page, i: number) => (await page.getByTestId('measured-tick').nth(i).boundingBox())!.x

  test('space toggles play; arrow keys step to the next measured time', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    await expect(time(page)).toHaveText('240')
    await expect(play(page)).toHaveAccessibleName('Play')
    // play from the end starts again at 0; a pause writes t to the link
    await page.keyboard.press('Space')
    await expect(play(page)).toHaveAccessibleName('Pause')
    await expect(play(page)).not.toHaveAttribute('aria-pressed')
    await expect.poll(async () => Number(await time(page).textContent())).toBeLessThan(200)
    await expect(page).not.toHaveURL(/[?&]t=/)
    await page.keyboard.press('Space')
    await expect(play(page)).toHaveAccessibleName('Play')
    await expect(page).toHaveURL(/[?&]t=/)
    // the arrows: the measured times of the run, each written to the link
    await go(`${MODEL}?t=0`)
    await answered(page)
    for (const [key, at] of [['ArrowRight', '0.5'], ['ArrowRight', '1'], ['ArrowRight', '5'], ['ArrowLeft', '1']] as const) {
      await page.keyboard.press(key)
      await expect(time(page)).toHaveText(at)
      await expect.poll(() => link(page)).toContain(`t=${at}`)
    }
    // on the scrubber too, and Space on the focused play button toggles once
    await page.getByTestId('scrubber').focus()
    await page.keyboard.press('ArrowRight')
    await expect(time(page)).toHaveText('5')
    await page.keyboard.press('Space')
    await expect(play(page)).toHaveAccessibleName('Pause')
    await page.keyboard.press('Space')
    await play(page).focus()
    await page.keyboard.press('Space')
    await expect(play(page)).toHaveAccessibleName('Pause')
    await page.keyboard.press('Space')
    await expect(play(page)).toHaveAccessibleName('Play')
  })

  test('the keys leave the knobs, the entity picker and text fields alone', async ({ page, go }) => {
    await go(`${MODEL}?t=1`)
    await answered(page)
    const slider = page.getByTestId('knobs').getByRole('slider', { name: 'Inhibit K10001' })
    await slider.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    await expect.poll(() => link(page)).toContain('"inhibit","K10001"')
    await page.getByTestId('knob-filter').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    await page.getByTestId('entity-picker').click()
    await page.getByTestId('entity-search').press('ArrowRight')
    await page.keyboard.press('Escape')
    await page.getByTestId('knobs').getByRole('tab', { name: 'Experiments' }).press('ArrowRight')
    await expect(play(page)).toHaveAccessibleName('Play')
    await expect(time(page)).toHaveText('1')
    expect(link(page)).toContain('t=1&')
  })

  test('log y: the curves on a log10 axis, said on each card; not on log2 fold change, which is already a log', async ({ page, go }) => {
    await go(`${MODEL}?x=${encodeURIComponent(JSON.stringify([['knockout', 'K10001']]))}`)
    await answered(page)
    const logY = page.getByTestId('scale').getByTestId('log-y')
    await logY.check()
    await expect.poll(() => link(page)).toContain('ly=1')
    const card = page.getByTestId('card').first()
    await expect(card.getByTestId('log-y')).toHaveText(' · log axis')
    // the y axis's words are the values, never their logs
    const ticks = await card.locator('svg text.tick:not([data-testid=x-tick])').allTextContents()
    expect(ticks.length).toBeGreaterThan(1)
    for (const v of ticks) expect(Number(v.replace('−', '-'))).toBeGreaterThan(0)
    await page.getByTestId('scale').locator('[data-scale=log2]').click()
    await expect(logY).toBeDisabled()
    await expect(logY).not.toBeChecked()
    await expect.poll(() => link(page)).not.toContain('ly=1')
    await expect(card.getByTestId('log-y')).toHaveCount(0)
  })

  test('measured-time ticks, log x (the Scale panel’s, for the scrubber and the curves), the speeds and loop', async ({ page, go }) => {
    await go(`${MODEL}?t=0.5`)
    await answered(page)
    const bar = page.getByTestId('transport')
    await expect(page.getByTestId('measured-tick')).toHaveCount(9)
    const logX = page.getByTestId('scale').getByTestId('log-x')
    await expect(logX).not.toBeChecked()
    const linear = await tickX(page, 1)
    await logX.check()
    await expect.poll(() => link(page)).toContain('lx=1')
    expect(await tickX(page, 1)).toBeGreaterThan(linear + 20)
    // the curves on log time too, said on each card
    await expect(page.getByTestId('card').first().getByTestId('log-x')).toHaveText(' · log time')
    // the playhead on the same map: at a measured time, on its tick
    const head = (await page.getByTestId('scrub-head').boundingBox())!
    const tick = (await page.getByTestId('measured-tick').nth(1).boundingBox())!
    expect(Math.abs(head.x + head.width / 2 - (tick.x + tick.width / 2))).toBeLessThan(1.5)
    await expect(bar.getByLabel('Speed')).toHaveValue('1')
    await expect(bar.getByLabel('Speed').locator('option')).toHaveText(['0.5×', '1×', '2×', '4×'])
    await bar.getByLabel('Speed').selectOption('4')
    // without loop a play stops at the end of the run; with it, it goes round
    await play(page).click()
    await expect(play(page)).toHaveAccessibleName('Play', { timeout: 30_000 })
    await expect(time(page)).toHaveText('240')
    const loop = bar.getByRole('button', { name: 'Loop' })
    await loop.click()
    await expect(loop).toHaveAttribute('aria-pressed', 'true')
    // every time shown, from here on: a play that goes round reaches the end and starts again, still playing
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid=time] b')!
      const w = window as unknown as { shown: number[] }
      w.shown = []
      new MutationObserver(() => w.shown.push(Number(el.textContent))).observe(el, { childList: true, characterData: true, subtree: true })
    })
    await play(page).click()
    const wentRound = () =>
      page.evaluate(() => {
        // it went forward, then back to an earlier time (round from the end), with no pause between
        const s = (window as unknown as { shown: number[] }).shown
        const on = s.findIndex((v, i) => i > 0 && v > s[i - 1])
        return on > 0 && s.some((v, i) => i > on && v < s[i - 1])
      })
    await expect.poll(wentRound, { timeout: 30_000 }).toBe(true)
    await expect(play(page)).toHaveAccessibleName('Pause')
    await play(page).click()
    await clean(page)
  })

  test('Share copies the whole view: the cards shown, the derived chip and, while playing, the time shown', async ({ page, go }) => {
    // the text Share copies, in every browser (no clipboard permission is asked)
    await page.addInitScript(() => {
      const w = window as unknown as { copied: string[] }
      w.copied = []
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (s: string) => (w.copied.push(s), Promise.resolve()) } })
    })
    await go(`${MODEL}?scale=log2`)
    await answered(page)
    const strip = page.getByTestId('curves')
    await strip.getByRole('button', { name: 'All', exact: true }).click()
    await page.getByTestId('derived-toggle').check()
    await expect.poll(() => link(page)).toContain('view=all')
    expect(link(page)).toContain('derived=1')
    // playing: the link's t is the last let go (none: the end); Share takes the playhead's
    await play(page).click()
    await expect.poll(async () => Number(await time(page).textContent())).toBeGreaterThan(0)
    await expect.poll(async () => Number(await time(page).textContent())).toBeLessThan(200)
    await page.getByTestId('share').click()
    const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied.at(-1)!)
    await play(page).click()
    const q = new URLSearchParams(new URL(copied).hash.split('?')[1])
    expect(q.get('view')).toBe('all')
    expect(q.get('derived')).toBe('1')
    expect(q.get('scale')).toBe('log2')
    const at = Number(q.get('t'))
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(240)
    // the link opens the same view
    await page.goto(copied)
    await settled(page)
    await answered(page)
    await expect(strip.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('derived-toggle')).toBeChecked()
    await expect(time(page)).toHaveText(String(+at.toPrecision(4)))
    // a link without them keeps the defaults
    await go(MODEL)
    await expect(strip.getByRole('button', { name: 'Chosen', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('derived-toggle')).not.toBeChecked()
  })

  test('the engine status never reads a 0 ms that was not measured', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const status = page.getByTestId('engine-status')
    const measured = new RegExp(`^${LABEL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · (<1|[1-9]\\d*) ms$`)
    await expect(status).toHaveText(measured)
    const slider = page.getByTestId('knobs').getByRole('slider', { name: 'Inhibit K10001' })
    const card = page.getByTestId('card').first()
    await slider.fill('80')
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M.+L/)
    // the cards say which change they draw (data-drawn): it is set with the status's time, in one update
    const curves = page.getByTestId('curves')
    await slider.fill('50')
    await expect(curves).toHaveAttribute('data-drawn', '[["inhibit","K10001",0.5]]')
    const before = await status.textContent()
    // a change already simulated is answered from the engine's cache: no simulation, so the status stays
    await slider.fill('80')
    await expect(curves).toHaveAttribute('data-drawn', '[["inhibit","K10001",0.8]]')
    await expect(status).toHaveText(before!)
    await expect(status).toHaveText(measured)
  })

  test('the knobs splitter does not save the band clamped to a small window', async ({ page, go }) => {
    await go(`${MODEL}?net=open`)
    await page.evaluate(() => localStorage.setItem('atlas.panels', JSON.stringify({ bandHeight: 900, knobsWidth: 330 })))
    await page.reload()
    await settled(page)
    expect((await box(page, 'net-band')).height).toBeLessThan(700)
    await page.getByTestId('split-knobs').press('ArrowLeft')
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('atlas.panels')!))).toEqual({ bandHeight: 900, knobsWidth: 346 })
  })

  test('the ticks are named in words, to the eye and to the scrubber', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const words = 'ticks: 9 measured times'
    await expect(page.getByTestId('tick-words')).toBeVisible()
    await expect(page.getByTestId('tick-words')).toHaveText(words)
    await expect(page.getByTestId('scrubber')).toHaveAccessibleDescription(words)
    // no hover text under the range, which takes every hover
    await expect(page.getByTestId('measured-tick').first()).not.toHaveAttribute('title')
  })

  test('outside the transport Up and Down are left to the page; on the scrubber they step', async ({ page, go }) => {
    await go(`${MODEL}?t=1`)
    await answered(page)
    await page.evaluate(() => {
      const w = window as unknown as { taken: boolean[] }
      w.taken = []
      window.addEventListener('keydown', (e) => w.taken.push(e.defaultPrevented))
    })
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowDown')
    expect(await page.evaluate(() => (window as unknown as { taken: boolean[] }).taken)).toEqual([false, false])
    await expect(time(page)).toHaveText('1')
    await page.getByTestId('scrubber').focus()
    await page.keyboard.press('ArrowUp')
    await expect(time(page)).toHaveText('5')
    await page.keyboard.press('ArrowDown')
    await expect(time(page)).toHaveText('1')
  })

  test('a drag, Home, End and the end of a play write t to the link, the default left out', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const scrub = page.getByTestId('scrubber')
    const b = (await scrub.boundingBox())!
    await page.mouse.move(b.x + b.width - 9, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 })
    await page.mouse.up()
    const dragged = Number(await time(page).textContent())
    expect(dragged).toBeGreaterThan(100)
    expect(dragged).toBeLessThan(140)
    await expect.poll(() => Number(/[?&]t=([0-9.]+)/.exec(link(page))?.[1])).toBeCloseTo(dragged, 0)
    await scrub.press('Home')
    await expect(time(page)).toHaveText('0')
    await expect.poll(() => link(page)).toMatch(/[?&]t=0(&|$)/)
    // the end of the run is the default t, so the link has none
    await scrub.press('End')
    await expect(time(page)).toHaveText('240')
    await expect(page).not.toHaveURL(/[?&]t=/)
    await scrub.press('Home')
    await expect.poll(() => link(page)).toContain('t=0')
    await page.getByLabel('Speed').selectOption('4')
    await play(page).click()
    await expect(play(page)).toHaveAccessibleName('Play', { timeout: 30_000 })
    await expect(time(page)).toHaveText('240')
    await expect(page).not.toHaveURL(/[?&]t=/)
  })

  test('back to the start and loop are drawn in the text colour, named in words, and loop shows when it is on', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const start = page.getByRole('button', { name: 'Back to the start' })
    const loop = page.getByRole('button', { name: 'Loop' })
    await expect(start).toHaveAttribute('title', 'Back to the start')
    await expect(loop).toHaveAttribute('title', 'Loop: off')
    const ink = await page.getByTestId('time').locator('b').evaluate((e) => getComputedStyle(e).color)
    for (const button of [start, loop]) {
      await expect(button).toHaveCSS('color', ink)
      expect((await button.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(18)
    }
    const off = await loop.evaluate((e) => getComputedStyle(e).backgroundColor)
    await loop.click()
    await expect(loop).toHaveAttribute('title', 'Loop: on')
    await expect(loop).toHaveAttribute('aria-pressed', 'true')
    await expect(loop).not.toHaveCSS('background-color', off)
  })
})

test.describe('the transport without measured times', () => {
  test.use({ serviceWorkers: 'block' })

  test('the scrubber keeps its own arrow keys', async ({ page, go }) => {
    await patchJson(page, 'runs/run-open-1/engine/knobs.json', (k) => (k.measured_times = []))
    await go(`${MODEL}?t=30`)
    await answered(page)
    await expect(page.getByTestId('measured-tick')).toHaveCount(0)
    await expect(page.getByTestId('tick-words')).toHaveCount(0)
    await page.getByTestId('scrubber').press('ArrowRight')
    await expect.poll(async () => Number(await page.getByTestId('time').locator('b').textContent())).toBeGreaterThan(30)
    // a step of 1 %, not the whole way
    expect(Number(await page.getByTestId('time').locator('b').textContent())).toBeLessThan(40)
    await expect(page).toHaveURL(/[?&]t=(?!30(&|$))/)
  })
})

test('at 1024 px the transport keeps the scrubber wide and every control inside it, at its fixed height', async ({ page, go }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await go(MODEL)
  await answered(page)
  expect((await box(page, 'scrubber')).width).toBeGreaterThanOrEqual(220)
  const bar = await box(page, 'transport')
  expect(bar.height).toBe(PANEL.transportNarrow)
  const status = await box(page, 'engine-status')
  expect(status.height).toBeLessThanOrEqual(36)
  expect(status.x + status.width).toBeLessThanOrEqual(bar.x + bar.width)
  // the transport as narrow as it was beside the old sidebar (794 px) and the longest words (change points of all three
  // curves): one line, whole, inside the transport, which keeps its height
  await narrowByOldSidebar(page)
  expect((await box(page, 'transport')).width).toBe(1024 - OLD_SIDEBAR)
  await page.evaluate((h) => (location.hash = h), `#${MODEL}?cp=1&x=${KNOCKOUT}`)
  await expect(page.getByTestId('tick-words')).toContainText('▽ measured')
  expect((await box(page, 'transport')).height).toBe(PANEL.transportNarrow)
  const fits = await page.getByTestId('tick-words').evaluate((w) => {
    const r = w.getBoundingClientRect(), t = w.closest('[data-testid=transport]')!.getBoundingClientRect()
    return { over: w.scrollWidth - w.clientWidth, inside: r.left >= t.left - 0.5 && r.right <= t.right + 0.5 && r.bottom <= t.bottom + 0.5 }
  })
  expect(fits).toEqual({ over: 0, inside: true })
})

// The time's words are as long as its unit makes them: with no unit stated, "240 (time unit not stated)". The transport's
// rows are fixed, so its time column takes those words' width on one line (never wrapping over the words' line under it)
// and its number a box wide enough for every label from 0.1 to 9999, so the scrubber stays put while the time runs.
test.describe('the transport with the time unit not stated', () => {
  test.use({ serviceWorkers: 'block' })

  /** where the time, the status and the words lie in the transport, and the time's own lines */
  const layout = (page: Page) =>
    page.evaluate(() => {
      const q = (id: string) => document.querySelector(`[data-testid=${id}]`) as HTMLElement
      const tr = q('transport'), cs = getComputedStyle(tr), b = tr.getBoundingClientRect()
      const inner = { left: b.left + parseFloat(cs.paddingLeft), right: b.right - parseFloat(cs.paddingRight), top: b.top + parseFloat(cs.paddingTop), bottom: b.bottom - parseFloat(cs.paddingBottom) }
      const row = parseFloat(cs.gridTemplateRows.split(' ')[0])
      const time = q('time'), tb = time.getBoundingClientRect(), status = q('engine-status').getBoundingClientRect()
      const words = q('tick-words')?.getBoundingClientRect() ?? null, scrub = q('scrubber').getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(time)
      const runs = [...range.getClientRects()].filter((r) => r.width > 0)
      const meets = (a: DOMRect, c: DOMRect) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5
      return {
        text: time.textContent!.replace(/\s+/g, ' ').trim(),
        width: tb.width, scrubLeft: scrub.left, height: b.height,
        // one line: every run of the time's text shares the line of the first (a wrapped run starts under the first's foot)
        oneLine: runs.every((r) => r.top < runs[0].bottom - 1) && time.scrollWidth <= time.clientWidth + 1,
        inRow: tb.top >= inner.top - 0.5 && tb.bottom <= inner.top + row + 0.5 && tb.left >= inner.left - 0.5,
        clearOfScrubber: tb.right <= scrub.left + 0.5,
        statusInside: status.top >= inner.top - 0.5 && status.bottom <= inner.bottom + 0.5 && status.right <= inner.right + 0.5,
        clearOfWords: words === null || (!meets(tb, words) && !meets(status, words)),
      }
    })

  const sound = async (page: Page, where: string) => {
    const l = await layout(page)
    expect(l.text, where).toMatch(/^\S+ \(time unit not stated\)$/)
    expect({ oneLine: l.oneLine, inRow: l.inRow, clearOfScrubber: l.clearOfScrubber, statusInside: l.statusInside, clearOfWords: l.clearOfWords }, where).toEqual({ oneLine: true, inRow: true, clearOfScrubber: true, statusInside: true, clearOfWords: true })
    return l
  }

  for (const [vw, vh] of [[1024, 768], [1100, 768]]) {
    test(`at ${vw} × ${vh}, at full width and as narrow as beside the old sidebar, the time reads on one line inside its row`, async ({ page, go }) => {
      await patchJson(page, 'runs/run-open-1/engine/knobs.json', (k) => (k.time_unit = null))
      await page.setViewportSize({ width: vw, height: vh })
      await go(`${MODEL}?cp=1&x=${KNOCKOUT}`)
      await answered(page)
      await expect(page.getByTestId('time')).toContainText('(time unit not stated)')
      // the transport's own width picks its form (narrower than PANEL.transportWide: two rows); its height is the token
      const form = async () => {
        const b = await box(page, 'transport')
        return { height: b.height, token: b.width < PANEL.transportWide ? PANEL.transportNarrow : PANEL.transport }
      }
      await sound(page, 'full width')
      let f = await form()
      expect(f.height).toBe(f.token)
      await narrowByOldSidebar(page)
      await sound(page, `narrowed by ${OLD_SIDEBAR} px`)
      f = await form()
      expect(f.height).toBe(f.token)
      expect(f.token).toBe(PANEL.transportNarrow)
    })
  }

  test('just wider than PANEL.transportWide (the tightest one-row transport), the time and the state stay in their row', async ({ page, go }) => {
    await patchJson(page, 'runs/run-open-1/engine/knobs.json', (k) => (k.time_unit = null))
    await page.setViewportSize({ width: 1440, height: 900 })
    await go(`${MODEL}?cp=1&x=${KNOCKOUT}`)
    await answered(page)
    let w = 0
    for (let vw = 1440, i = 0; i < 4; i++) {
      w = (await box(page, 'transport')).width
      if (w >= PANEL.transportWide + 2 && w <= PANEL.transportWide + 12) break
      vw += PANEL.transportWide + 6 - w
      await page.setViewportSize({ width: Math.round(vw), height: 900 })
      await page.waitForTimeout(100)
    }
    expect(w).toBeGreaterThanOrEqual(PANEL.transportWide)
    expect(w).toBeLessThanOrEqual(PANEL.transportWide + 12)
    const l = await sound(page, `transport ${Math.round(w)} px`)
    expect(l.height).toBe(PANEL.transport)
    expect((await box(page, 'scrubber')).width, 'the scrubber').toBeGreaterThanOrEqual(220)
  })

  test('the time keeps its width, and the scrubber its place, while the time runs', async ({ page, go }) => {
    await patchJson(page, 'runs/run-open-1/engine/knobs.json', (k) => (k.time_unit = null))
    await page.setViewportSize({ width: 1024, height: 768 })
    await go(`${MODEL}?t=0`)
    await answered(page)
    const seen: { t: string; width: number; scrubLeft: number }[] = []
    // (the last two are the longest a time of the run can read: more than six characters)
    for (const t of ['0', '0.6123', '5', '12.34', '123.4', '240', '0.001234', '0.0001234']) {
      await page.evaluate((h) => (location.hash = h), `#${MODEL}?t=${t}`)
      await expect(page.getByTestId('time').locator('b')).toHaveText(t === '0.0001234' ? '1.234e-4' : t)
      const l = await sound(page, `t = ${t}`)
      seen.push({ t, width: Math.round(l.width * 2) / 2, scrubLeft: Math.round(l.scrubLeft * 2) / 2 })
    }
    expect(new Set(seen.map((s) => s.width)).size, JSON.stringify(seen)).toBe(1)
    expect(new Set(seen.map((s) => s.scrubLeft)).size, JSON.stringify(seen)).toBe(1)
  })
})

// The cards at the desktop's narrowest widths (the site has no sidebar: the Explorer has the window's width): no card
// loses its plot, and no word is cut (the axis words wrap between words only, under the title when the header is tight).
test.describe('the cards at 1024 and 1280 px', () => {
  const DOSE = x(['dose', ['inhibit', 'K10001', 0.8]])
  const VIEWS = [
    ['fold change', ''],
    ['log2 fold change with the dose response and the band open', `scale=log2&net=open&x=${DOSE}`],
    ['Δ', `x=${DOSE}&dd=1`],
    ['top 5 of both kinds (similar curves)', 'sim=5:both'],
  ] as const

  /** Read at rest (after two rendering updates: read in the gap after a change, the drawing can be larger than its box
   *  for that moment): every card's plot is at least 120 px tall; its drawing is at scale 1, its own size on screen (the
   *  CSS that fits it into a box that just changed never squashes it at rest) and inside the card; no word of a card's
   *  title, axis, chip, legend or note is broken across lines or wider than its box. */
  async function readable(page: Page, what: string) {
    await frames(page)
    const bad = await page.evaluate(() => {
      const out: string[] = []
      const cards = [...document.querySelectorAll('[data-testid=card]')]
      if (!cards.length) out.push('no card')
      for (const card of cards) {
        const title = card.querySelector('h3')?.textContent ?? '?'
        const plot = card.querySelector('.plot')!.getBoundingClientRect().height
        const svg = card.querySelector('.plot svg')?.getBoundingClientRect().height ?? 0
        if (plot < 120 || svg < 120) out.push(`${title}: the plot is ${plot} px (its drawing ${svg} px)`)
        // the card holds its plot: nothing of it is cut off under the next row
        const box = card.getBoundingClientRect(), el = card.querySelector<SVGSVGElement>('.plot svg'), drawing = el?.getBoundingClientRect()
        if (drawing && drawing.bottom > box.bottom + 0.5) out.push(`${title}: the drawing ends ${Math.round(drawing.bottom - box.bottom)} px below its card`)
        // at scale 1: drawn at its own size, not fitted into a box smaller than the size it was computed for
        if (el && drawing) {
          const own = { w: el.width.baseVal.value, h: el.height.baseVal.value }
          if (Math.abs(drawing.width - own.w) > 0.5 || Math.abs(drawing.height - own.h) > 0.5) out.push(`${title}: the drawing is ${drawing.width.toFixed(1)} × ${drawing.height.toFixed(1)} px on screen, its own size ${own.w} × ${own.h}`)
        }
        // the title and its axis words stay in the header's text, which the chip does not cover
        const head = card.querySelector('.head-text')!.getBoundingClientRect()
        const chip = card.querySelector('.chip')?.getBoundingClientRect()
        if (chip && chip.left < head.right - 1 && chip.top < head.bottom - 1 && chip.bottom > head.top + 1) out.push(`${title}: the chip covers the title`)
        for (const el of card.querySelectorAll('h3, .scale, .chip, .legend li, .note')) {
          const box = (el.closest('.head-text') ?? el).getBoundingClientRect()
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            for (const m of (n.textContent ?? '').matchAll(/\S+/g)) {
              const r = document.createRange()
              r.setStart(n, m.index!)
              r.setEnd(n, m.index! + m[0].length)
              const rects = [...r.getClientRects()].filter((x) => x.width > 0)
              if (rects.length > 1) out.push(`${title}: "${m[0]}" is broken across ${rects.length} lines in .${el.className}`)
              for (const x of rects) if (x.left < box.left - 1 || x.right > box.right + 1) out.push(`${title}: "${m[0]}" is wider than its box .${el.className} (${Math.round(box.width)} px)`)
            }
          }
        }
      }
      return out
    })
    expect(bad, what).toEqual([])
  }

  async function everyView(page: Page, size: string) {
    for (const [name, query] of VIEWS) {
      await page.evaluate((h) => (location.hash = h), `#${MODEL}${query ? `?${query}` : ''}`)
      const card = page.getByTestId('card').first()
      if (name === 'Δ') await expect(card.getByTestId('delta-axis')).toBeVisible()
      else if (query.includes('sim=')) await expect(card.getByTestId('sim-line')).toHaveCount(9)
      else if (query) await expect(card.locator('path.dose')).toHaveCount(4)
      if (query.includes('log2')) await expect(card.locator('header .scale')).toContainText('log2')
      await readable(page, `${size}, ${name}`)
    }
  }

  test('at 1024 × 768 every card keeps its plot and every word whole', async ({ page, go }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await go(MODEL)
    await answered(page)
    await everyView(page, '1024')
  })

  // the narrowest, shortest cards a visitor can have: 1024 × 768 with the knobs panel at its widest (as narrow as the
  // cards were beside the old sidebar)
  test('at 1024 × 768 with the knobs panel at its widest, every card keeps its plot and every word whole', async ({ page, go }) => {
    await widestKnobs(page)
    await page.setViewportSize({ width: 1024, height: 768 })
    await go(MODEL)
    await answered(page)
    await atWidestKnobs(page)
    await everyView(page, `1024, knobs ${PANEL.knobsMax} px`)
  })

  // A card's plot box is measured (a ResizeObserver) only at the browser's next rendering update, and the cards of a
  // row share its height: from Δ at the narrowest cards to fold change, the Protein card's box shrinks by 41 px while
  // its last measure is still the Δ one. Read in the same task as the change, before any rendering update, every card
  // must already hold its whole drawing inside its plot (CI's WebKit read the cards there once: "the drawing ends 36 px
  // below its card"); and each read must find that gap, a drawing computed for a larger box than its plot is now, or it
  // proves nothing.
  test('at 1024 × 768 with the knobs panel at its widest, a card holds its whole drawing before its plot is measured again', async ({ page, go }) => {
    await widestKnobs(page)
    await page.setViewportSize({ width: 1024, height: 768 })
    await go(`${MODEL}?x=${DOSE}&dd=1`)
    await answered(page)
    await atWidestKnobs(page)
    /** go from one view to the next and read every card in the same task, once the next view is in the page (`gone`
     *  matches nothing): the page's own hashchange handler runs first and its DOM update follows in microtasks */
    const change = (to: string, gone: string) => page.evaluate(({ h, gone }) => new Promise<string[]>((res) => {
      const read = () => {
        const cards = [...document.querySelectorAll('[data-testid=card]')]
        const out = cards.flatMap((c) => {
          const title = c.querySelector('h3')?.textContent ?? '?'
          const el = c.querySelector<SVGSVGElement>('.plot svg'), plot = c.querySelector('.plot')!.getBoundingClientRect()
          if (!el) return [`${title}: no drawing`]
          const d = el.getBoundingClientRect()
          return [
            ...(d.bottom > plot.bottom + 0.5 ? [`${title}: the drawing ends ${Math.round(d.bottom - plot.bottom)} px below its plot`] : []),
            ...(d.right > plot.right + 0.5 ? [`${title}: the drawing ends ${Math.round(d.right - plot.right)} px right of its plot`] : []),
          ]
        })
        // the gap is there: some card's drawing was computed for a box taller than its plot is now
        const gap = cards.some((c) => {
          const el = c.querySelector<SVGSVGElement>('.plot svg')
          return !!el && el.height.baseVal.value > c.querySelector('.plot')!.getBoundingClientRect().height + 0.5
        })
        return gap ? out : [...out, 'no card was read in the gap: every drawing was already computed for its plot as it is now']
      }
      addEventListener('hashchange', () => {
        const wait = (n: number): void => {
          if (!document.querySelector(gone)) return res(read())
          if (n === 0) return res(['the view did not change within the task'])
          queueMicrotask(() => wait(n - 1))
        }
        queueMicrotask(() => wait(100))
      }, { once: true })
      location.hash = h
    }), { h: `#${MODEL}${to}`, gone })
    // from Δ to fold change: the Δ note goes, the Protein card's box shrinks by 41 px
    await expect(page.getByTestId('card').first().getByTestId('delta-axis')).toBeVisible()
    await frames(page)
    expect(await change('', '[data-testid=delta-axis]'), 'fold change after Δ').toEqual([])
    await readable(page, '1024, widest knobs, fold change after Δ')
    // change points off: measured's spans and the rows they took under the time axis go
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?cp=1&x=${KNOCKOUT}`)
    await expect(page.locator('[data-testid=card] line.cp-span').first()).toBeAttached()
    await frames(page)
    expect(await change(`?x=${KNOCKOUT}`, '[data-testid=card] line.cp-span'), 'change points off').toEqual([])
    await readable(page, '1024, widest knobs, change points off')
  })

  test('at 1280 × 800 every card keeps its plot and every word whole', async ({ page, go }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await go(MODEL)
    await answered(page)
    await everyView(page, '1280')
  })
})

// Where the dynamics change: each curve of a card (as fitted, your change, measured) gets its change points (atlas-core's
// cpdust), found on the curve's own values; the band's sparklines tick and the scrubber marks them.
test.describe('change points', () => {
  const link = (page: Page) => decodeURIComponent(new URL(page.url()).hash)
  const DOSE = x(['dose', ['inhibit', 'K10001', 0.8]])
  const LEGEND = ['as fitted', 'your change', 'measured'].map((c) => `${c} — change point (computed by the atlas, cpdust)`)
  /** each mark as "<card> <curve> <time> <x>" */
  const placed = (page: Page) => page.getByTestId('cp-mark').evaluateAll((els) => els.map((e) => `${e.closest('article')!.querySelector('h3')!.textContent} ${e.getAttribute('data-curve')} ${e.getAttribute('data-t')} ${e.querySelector('line')!.getAttribute('x1')}`).sort())

  test('the tickbox marks all three curves and the legend names each', async ({ page, go }) => {
    await go(`${MODEL}?x=${KNOCKOUT}`)
    await answered(page)
    const card = page.getByTestId('card').first()
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M/)
    await expect(page.getByTestId('cp-mark')).toHaveCount(0)
    await expect(page.getByTestId('cp-legend')).toHaveCount(0)
    await expect(page.getByTestId('cp-tick')).toHaveCount(0)
    const tick = page.getByTestId('curves').getByRole('checkbox', { name: 'Show where the dynamics change' })
    await tick.check()
    await expect.poll(() => link(page)).toContain('cp=1')
    // every card of the measured gene: marks on as fitted, your change and measured
    for (const c of await page.getByTestId('card').all())
      await expect.poll(() => c.getByTestId('cp-mark').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-curve')))].sort())).toEqual(['changed', 'fitted', 'measured'])
    await expect(page.getByTestId('cp-legend').locator('li')).toHaveText(LEGEND)
    // each mark in its curve's line style: as fitted solid, your change dashed in the change colour, measured a dotted
    // span with a cap at each end (no circle: nothing a change point draws looks like a measured value)
    const style = (curve: string) => card.locator(`[data-testid=cp-mark][data-curve=${curve}]`).first().evaluate((g) => {
      const line = g.querySelector('line')!, cs = getComputedStyle(line)
      return { stroke: cs.stroke, dash: cs.strokeDasharray, caps: g.querySelectorAll('.cp-cap').length, circles: g.querySelectorAll('circle').length }
    })
    const ink = await card.locator('path.fitted').evaluate((e) => getComputedStyle(e).stroke)
    const change = await card.locator('path.changed').evaluate((e) => getComputedStyle(e).stroke)
    expect(await style('fitted')).toEqual({ stroke: ink, dash: 'none', caps: 0, circles: 0 })
    expect(await style('changed')).toMatchObject({ stroke: change, caps: 0, circles: 0 })
    expect((await style('changed')).dash).not.toBe('none')
    expect(await style('measured')).toMatchObject({ stroke: ink, caps: 2, circles: 0 })
    expect((await style('measured')).dash).not.toBe('none')
    // measured's spans are outside the data: under the time axis and its words, inside the drawing, which is inside its
    // card
    for (const c of await page.getByTestId('card').all())
      expect(await c.evaluate((el) => {
        const svg = el.querySelector('.plot svg')!.getBoundingClientRect()
        if (svg.bottom > el.getBoundingClientRect().bottom + 0.5) return false
        const axis = Math.max(...[...el.querySelectorAll('[data-testid=x-tick]')].map((t) => t.getBoundingClientRect().bottom))
        const spans = [...el.querySelectorAll('[data-testid=cp-mark][data-curve=measured]')].map((m) => m.getBoundingClientRect())
        return spans.length > 0 && spans.every((r) => r.top >= axis - 0.5 && r.bottom <= svg.bottom + 0.5)
      }), await c.locator('h3').textContent() ?? '').toBe(true)
    // their rows are laid out on the card's own time axis: spans of a row are more than 8 px apart, and a span is on a
    // further row only where it would come within 8 px of a span on each row before it (a wide card stacks no more
    // rows than its spans need)
    for (const c of await page.getByTestId('card').all())
      expect(await c.evaluate((el) => {
        const spans = [...el.querySelectorAll('[data-testid=cp-mark][data-curve=measured] line.cp-span')].map((l) => {
          const r = l.getBoundingClientRect()
          return { x1: r.left, x2: r.right, y: Math.round(r.top + r.height / 2) }
        })
        const rows = [...new Set(spans.map((sp) => sp.y))].sort((a, b) => a - b)
        return spans.every((sp) => {
          if (spans.some((u) => u !== sp && u.y === sp.y && u.x1 <= sp.x1 && u.x2 + 8 >= sp.x1 + 0.5)) return false
          return rows.slice(0, rows.indexOf(sp.y)).every((y) => spans.some((u) => u.y === y && u.x1 <= sp.x1 + 0.5 && u.x2 + 8 >= sp.x1 - 0.5))
        })
      }), await c.locator('h3').textContent() ?? '').toBe(true)
    // in words in the plot's label
    await expect(card.getByRole('img')).toHaveAttribute('aria-label', /; change points \(computed by the atlas, cpdust\): as fitted at t = [\d., ]+; your change at t = [\d., ]+; measured at t = [\d., ]+$/)
    // no two curves' scrubber marks cover each other: each curve's are in a height of their own
    const lanes = await page.getByTestId('cp-tick').evaluateAll((els) => {
      const by: Record<string, [number, number]> = {}
      for (const e of els) {
        const r = e.getBoundingClientRect(), c = e.getAttribute('data-curve')!
        by[c] = [Math.min(by[c]?.[0] ?? r.top, r.top), Math.max(by[c]?.[1] ?? r.bottom, r.bottom)]
      }
      return Object.values(by).sort((a, b) => a[0] - b[0])
    })
    expect(lanes.length).toBe(3)
    for (let i = 1; i < lanes.length; i++) expect(lanes[i][0], JSON.stringify(lanes)).toBeGreaterThanOrEqual(lanes[i - 1][1] - 0.5)
    // the scrubber marks each time a card's curve changes, and names them
    const cardTimes = await page.getByTestId('cp-mark').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-curve')}@${e.getAttribute('data-t')}`))
    const scrub = await page.getByTestId('cp-tick').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-curve')}@${e.getAttribute('data-t')}`))
    expect(scrub.length).toBeGreaterThan(0)
    expect([...new Set(cardTimes)].sort()).toEqual([...scrub].sort())
    // by shape and in words, never by colour alone
    const glyph = (curve: string) => page.locator(`[data-testid=cp-tick][data-curve=${curve}] path`).first().evaluate((e) => ({ d: e.getAttribute('d'), fill: getComputedStyle(e).fill, stroke: getComputedStyle(e).stroke }))
    const [fitted, changed, measured] = [await glyph('fitted'), await glyph('changed'), await glyph('measured')]
    expect(changed.d).not.toBe(fitted.d)
    expect(fitted.fill).toBe(fitted.stroke)
    expect(measured.fill).not.toBe(measured.stroke)
    await expect(page.getByTestId('tick-words')).toHaveText('ticks: 9 measured times · change points (computed by the atlas, cpdust): ▼ as fitted, ◆ your change, ▽ measured')
    // the band's tickbox is the same switch; its sparklines tick (as fitted on the foot, your change from the top) and its
    // legend names them
    await page.getByTestId('net-toggle').click()
    const bandTick = page.getByTestId('net-band').getByRole('checkbox', { name: 'Show where the dynamics change' })
    await expect(bandTick).toBeChecked()
    await expect(page.locator('[data-testid=net-cascade] line.tick.fitted').first()).toBeAttached()
    await expect(page.locator('[data-testid=net-cascade] line.tick.changed').first()).toBeAttached()
    await expect(page.getByTestId('net-cp-legend')).toHaveText(LEGEND.slice(0, 2))
    // switching the scale moves no mark: the same curves, times and places
    const before = await placed(page)
    expect(before.length).toBeGreaterThan(8)
    await page.getByTestId('scale').getByRole('button', { name: 'log2 fold change', exact: true }).click()
    await expect.poll(() => link(page)).toContain('scale=log2')
    await expect(card.locator('header .scale')).toContainText('log2')
    await expect.poll(() => placed(page)).toEqual(before)
    // off on the band: off everywhere, and cp leaves the link
    await bandTick.uncheck()
    await expect.poll(() => link(page)).not.toContain('cp=1')
    await expect(tick).not.toBeChecked()
    await expect(page.getByTestId('cp-mark')).toHaveCount(0)
    await expect(page.getByTestId('cp-legend')).toHaveCount(0)
    await expect(page.locator('[data-testid=net-cascade] line.tick')).toHaveCount(0)
    await expect(page.getByTestId('cp-tick')).toHaveCount(0)
    await expect(page.getByTestId('tick-words')).toHaveText('ticks: 9 measured times')
  })

  test('at 1024 px the band’s tickbox and the legends keep every word whole', async ({ page, go }) => {
    // the narrowest band a visitor can have: the knobs panel at its widest (as narrow as beside the old sidebar)
    await widestKnobs(page)
    await page.setViewportSize({ width: 1024, height: 768 })
    await go(`${MODEL}?net=open&cp=1`)
    await answered(page)
    await atWidestKnobs(page)
    // no change ("no change" is the bar's widest count), then a change
    for (const query of ['net=open&cp=1', `net=open&cp=1&x=${KNOCKOUT}`]) {
      await page.evaluate((h) => (location.hash = h), `#${MODEL}?${query}`)
      await expect(page.getByTestId('net-changes')).toHaveText(query.includes('x=') ? '1 change' : 'no change')
      await expect(page.getByTestId('cp-mark').first()).toBeAttached()
      await whole(page, query)
    }
  })

  /** Every word of the band's bar label and the change-point legends is whole and in its box; the bar's label box is
   *  inside the bar. */
  async function whole(page: Page, what: string) {
    const bad = await page.evaluate(() => {
      const out: string[] = []
      const bar = document.querySelector('[data-testid=net-band] .bar')!.getBoundingClientRect()
      const label = document.querySelector('[data-testid=net-band] .bar label')!.getBoundingClientRect()
      if (label.top < bar.top - 0.5 || label.bottom > bar.bottom + 0.5 || label.right > bar.right + 0.5) out.push(`the bar's label (${Math.round(label.height)} px tall) leaves the bar (${Math.round(bar.height)} px)`)
      for (const el of document.querySelectorAll('[data-testid=net-band] .bar label, [data-testid=net-cp-legend], [data-testid=cp-legend] li, [data-testid=curves] .line label')) {
        const box = el.getBoundingClientRect()
        const within = el.closest('.bar') ? bar : box
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let n = walk.nextNode(); n; n = walk.nextNode())
          for (const m of (n.textContent ?? '').matchAll(/\S+/g)) {
            const r = document.createRange()
            r.setStart(n, m.index!)
            r.setEnd(n, m.index! + m[0].length)
            const rects = [...r.getClientRects()].filter((x) => x.width > 0)
            if (rects.length > 1) out.push(`"${m[0]}" is broken across lines`)
            for (const x of rects) if (x.left < Math.max(box.left, within.left) - 1 || x.right > Math.min(box.right, within.right) + 1 || x.top < within.top - 1 || x.bottom > within.bottom + 1) out.push(`"${m[0]}" leaves its box (${el.textContent!.trim().slice(0, 40)})`)
          }
      }
      return out
    })
    expect(bad, what).toEqual([])
  }

  test('they are found once per result: a move of the playhead does not search again', async ({ page, go }) => {
    // the page's opt-in timing (vendor/pkv/lib/perf/spans.ts) records each search as a span
    await page.addInitScript(() => ((globalThis as { __PKV_PROFILE__?: boolean }).__PKV_PROFILE__ = true))
    await go(`${MODEL}?cp=1&net=open&t=0&x=${KNOCKOUT}`)
    await answered(page)
    await expect(page.locator('[data-testid=net-cascade] line.tick.changed').first()).toBeAttached()
    const searches = () => page.evaluate(() => ((globalThis as { __PKV_SPANS__?: { stage: string }[] }).__PKV_SPANS__ ?? []).filter((s) => s.stage === 'changepoints').length)
    // settled: no search pending
    let n = -1
    await expect.poll(async () => {
      const was = n
      n = await searches()
      return n > 0 && n === was
    }, { intervals: [300] }).toBe(true)
    for (const at of ['0.5', '1', '5']) {
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => link(page)).toContain(`t=${at}`)
    }
    await page.waitForTimeout(500)
    expect(await searches()).toBe(n)
    // a new result does search again (what the count counts)
    await page.getByTestId('scale').getByRole('button', { name: 'log2 fold change', exact: true }).click()
    await expect.poll(searches).toBeGreaterThan(n)
  })

  test('the hover names the curve', async ({ page, go }) => {
    await go(`${MODEL}?cp=1&x=${KNOCKOUT}`)
    await answered(page)
    const card = page.getByTestId('card').first()
    const tip = card.getByTestId('cp-tip')
    const mark = (curve: string) => card.locator(`[data-testid=cp-mark][data-curve=${curve}]`).first()
    await expect(mark('measured')).toBeAttached()
    await mark('measured').hover()
    await expect(tip).toHaveText('measured: changes between t = 5 and 15 (replicates r1 and r2)')
    // a step or a ramp: drawn at the first time after the change, which is within what the hover names
    for (const [curve, words] of [['fitted', 'as fitted'], ['changed', 'your change']] as const) {
      await mark(curve).hover()
      await expect(tip).toHaveText(new RegExp(`^${words}: changes between t = [\\d.]+ and [\\d.]+$`))
      const [after, until] = [...(await tip.textContent())!.matchAll(/t = ([\d.]+) and ([\d.]+)/g)][0].slice(1).map(Number)
      const t = Number(await mark(curve).getAttribute('data-t'))
      expect(after < t && t <= until, `${after} < ${t} ≤ ${until}`).toBe(true)
    }
    await page.mouse.move(0, 0)
    await expect(tip).toHaveCount(0)
  })

  test('in the Δ view the marks hide and the tickbox stays; the band, which draws no Δ, keeps its ticks', async ({ page, go }) => {
    await go(`${MODEL}?cp=1&net=open&x=${DOSE}&dd=1`)
    await answered(page)
    await expect(page.locator('[data-testid=net-cascade] line.tick.fitted').first()).toBeAttached()
    await expect(page.getByTestId('net-cp-legend').first()).toHaveText('as fitted — change point (computed by the atlas, cpdust)')
    const card = page.getByTestId('card').first()
    await expect(card.getByTestId('delta-axis')).toBeVisible()
    await expect(card.locator('path.dose')).toHaveCount(4)
    await expect(card.getByTestId('card-note')).toContainText('change points are not shown')
    await expect(page.getByTestId('curves').getByRole('checkbox', { name: 'Show where the dynamics change' })).toBeChecked()
    await expect(page.getByTestId('cp-mark')).toHaveCount(0)
    await expect(page.getByTestId('cp-legend')).toHaveCount(0)
    await expect(page.getByTestId('cp-tick')).toHaveCount(0)
    // Δ off: the marks are back
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?cp=1&net=open&x=${DOSE}`)
    await expect(card.getByTestId('delta-axis')).toHaveCount(0)
    await expect(card.locator('[data-testid=cp-mark][data-curve=fitted]').first()).toBeAttached()
    await expect(page.getByTestId('cp-legend').locator('li')).toHaveText(LEGEND)
  })
})

// Similar: top k (the spec's "Similar: top k"): the pool picks the query (model: as fitted from the index, your change
// live; measured: the card's replicates from the index; both: k of each), the matches drawn as thin grey lines over the
// range compared, named on hover, a click opening that model's Explorer or the study; the band keeps the cards' nodes
// and this model's nodes of their matches bright and dims the rest.
test.describe('similar curves, top k', () => {
  const link = (page: Page) => decodeURIComponent(new URL(page.url()).hash)
  const CARDS = ['S5 phospho', 'T9 phospho', 'mRNA', 'Protein']
  /** the cards' titles and their number of match lines, by kind */
  const counts = (page: Page) => page.getByTestId('card').evaluateAll((els) => els.map((e) => {
    const lines = [...e.querySelectorAll('[data-testid=sim-line]')]
    return `${e.querySelector('h3')!.textContent}: ${lines.filter((l) => l.getAttribute('data-kind') === 'model').length} model, ${lines.filter((l) => l.getAttribute('data-kind') === 'measured').length} measured`
  }))
  const node = (page: Page, key: string) => page.locator(`[data-testid=net-cascade] [data-key="${key}"]`)
  /** a point on a match's line, in the window (half way along it): where the pointer finds it */
  const onLine = (line: Locator) => line.locator('path.sim-hit').evaluate((p: SVGPathElement) => {
    const q = p.getPointAtLength(p.getTotalLength() / 2), m = p.getScreenCTM()!
    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f }
  })
  const BANDS_OWN = ['site:P10001_S_5', 'site:P10001_T_9', 'mrna:P10001', 'protein:P10001']

  test('top 5 draws five grey lines per card and dims the rest of the band', async ({ page, go }) => {
    await go(`${MODEL}?sim=5:measured&net=open`)
    await answered(page)
    await expect.poll(() => counts(page)).toEqual(CARDS.map((c) => `${c}: 0 model, 5 measured`))
    // thin and grey, under the card's own lines, named in the card's legend
    const card = page.getByTestId('card').first()
    const line = card.getByTestId('sim-path').first()
    const ink3 = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--atlas-ink-3').trim())
    expect(await line.evaluate((e) => parseFloat(getComputedStyle(e).strokeWidth))).toBeLessThanOrEqual(1.2)
    expect(await line.evaluate((e) => getComputedStyle(e).stroke)).toBe(await page.evaluate((c) => { const d = document.createElement('div'); d.style.color = c; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v }, ink3))
    await expect(card.getByTestId('sim-legend')).toHaveText(['similar (computed by the atlas, top k): measured curves'])
    await expect(card.getByTestId('card-note')).toContainText('similar measured curves: to the card’s measured values (2 replicates), from the index; your change does not change them')
    // the band: the cards' own nodes bright, the model's nodes no match is of dimmed, and its legend says so
    for (const k of BANDS_OWN) await expect(node(page, k)).toHaveAttribute('opacity', '1')
    // a node of a match (GENEP2's measured curves of this study are among the five nearest): bright, though no card's
    for (const k of ['site:P10002_Y_3', 'mrna:P10002', 'protein:P10002']) await expect(node(page, k)).toHaveAttribute('opacity', '1')
    for (const k of ['kinase:K10001', 'tf:T10001', 'mrna:T10001', 'protein:T10001']) await expect(node(page, k)).toHaveAttribute('opacity', '0.35')
    await expect(page.getByTestId('net-sim')).toHaveText('similar, top 5: the cards’ nodes and this model’s nodes of their matches stay bright; the rest is dimmed')
    // off: nothing drawn, nothing dimmed, sim leaves the link
    await page.getByTestId('sim').getByRole('button', { name: 'off', exact: true }).click()
    await expect.poll(() => link(page)).not.toContain('sim=')
    await expect(page.getByTestId('sim-line')).toHaveCount(0)
    await expect(page.getByTestId('net-sim')).toHaveCount(0)
    await expect(node(page, 'kinase:K10001')).toHaveAttribute('opacity', '1')
  })

  test('sim=5 is the model pool: as many lines as share the value type, and "n of k" says so', async ({ page, go }) => {
    await go(`${MODEL}?sim=5`)
    await answered(page)
    // pool 3 (phospho) has 6 curves, pools 4 and 5 four each: less the card's own study and entity (both runs')
    await expect.poll(() => counts(page)).toEqual(['S5 phospho: 4 model, 0 measured', 'T9 phospho: 4 model, 0 measured', 'mRNA: 2 model, 0 measured', 'Protein: 2 model, 0 measured'])
    const notes = page.getByTestId('card').getByTestId('card-note')
    await expect(notes.nth(0)).toContainText('similar model curves: to as fitted, from the index; 4 of 5: only 4 curves can be compared with it')
    await expect(notes.nth(2)).toContainText('similar model curves: to as fitted, from the index; 2 of 5: only 2 curves can be compared with it')
    // what cannot be seen apart is said: two runs' identical curves drawn as one line, mRNA's two under as fitted; in
    // room kept for the longest such words, so saying them never resizes a plot (no ResizeObserver loop, no late frame)
    const unseen = (i: number) => page.getByTestId('card').nth(i).getByTestId('card-unseen')
    await expect(unseen(0)).toHaveText('4 similar curves are drawn as 2 lines (they coincide)')
    await expect(unseen(2)).toHaveText('2 similar curves lie under as fitted')
    await expect(unseen(3)).toHaveText('2 similar curves are drawn as 1 line (they coincide)')
    const fits = await page.getByTestId('card').locator('.unseen').evaluateAll((els) =>
      els.map((el) => { const p = el.querySelector('p'); return !p || p.getBoundingClientRect().height <= el.getBoundingClientRect().height + 0.5 }))
    expect(fits).toEqual([true, true, true, true])
    await expect(page.getByTestId('sim').getByRole('button', { name: 'model', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  test('sim=99 in the URL shows top 20 and says it was clamped', async ({ page, go }) => {
    await go(`${MODEL}?sim=99:measured`)
    await answered(page)
    await expect.poll(() => counts(page)).toEqual(CARDS.map((c) => `${c}: 0 model, 20 measured`))
    await expect(page.getByTestId('sim-k')).toHaveText('20')
    await expect(page.getByTestId('notice')).toContainText('sim=99:measured: k 99 is outside 1–20, so 20 is used')
    await expect(page.getByTestId('sim').getByRole('button', { name: 'More similar curves (k + 1)' })).toBeDisabled()
  })

  test('the controls turn top k on and off, step k and pick the pool; the link keeps them', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const sim = page.getByTestId('sim')
    await expect(sim.getByRole('button', { name: 'off', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(sim.getByRole('button', { name: 'More similar curves (k + 1)' })).toBeDisabled()
    await expect(page.getByTestId('sim-line')).toHaveCount(0)
    await sim.getByRole('button', { name: 'top k', exact: true }).click()
    await expect.poll(() => link(page)).toContain('sim=5')
    await expect.poll(() => counts(page)).toEqual(['S5 phospho: 4 model, 0 measured', 'T9 phospho: 4 model, 0 measured', 'mRNA: 2 model, 0 measured', 'Protein: 2 model, 0 measured'])
    await sim.getByRole('button', { name: 'Fewer similar curves (k − 1)' }).click()
    await expect(page.getByTestId('sim-k')).toHaveText('4')
    await expect.poll(() => link(page)).toMatch(/sim=4(&|$)/)
    await sim.getByRole('button', { name: 'measured', exact: true }).click()
    await expect.poll(() => link(page)).toContain('sim=4:measured')
    await expect.poll(() => counts(page)).toEqual(CARDS.map((c) => `${c}: 0 model, 4 measured`))
    // both: k of each, the two kinds drawn with different dashes and named apart in the legend
    await sim.getByRole('button', { name: 'both', exact: true }).click()
    await expect.poll(() => link(page)).toContain('sim=4:both')
    await expect.poll(() => counts(page)).toEqual(['S5 phospho: 4 model, 4 measured', 'T9 phospho: 4 model, 4 measured', 'mRNA: 2 model, 4 measured', 'Protein: 2 model, 4 measured'])
    const card = page.getByTestId('card').first()
    const dash = (kind: string) => card.locator(`[data-testid=sim-path][data-kind=${kind}]`).first().evaluate((e) => getComputedStyle(e).strokeDasharray)
    expect(await dash('model')).not.toBe(await dash('measured'))
    await expect(card.getByTestId('sim-legend')).toHaveText(['similar (computed by the atlas, top k): model curves', 'similar (computed by the atlas, top k): measured curves'])
    await sim.getByRole('button', { name: 'model', exact: true }).click()
    await expect.poll(() => link(page)).toMatch(/sim=4(&|$)/)
  })

  test('a hover names the match; a click opens that model’s Explorer at that entity, or the study', async ({ page, go }) => {
    await go(`${MODEL}?sim=2`)
    await answered(page)
    const card = page.getByTestId('card').first()
    await expect(card.getByTestId('sim-line')).toHaveCount(2)
    const tip = card.getByTestId('sim-tip')
    // the second nearest to S5 phospho as fitted: run-open-2's T9 phospho (the first is run-open-1's, at the same distance)
    const second = card.getByTestId('sim-line').nth(1)
    // a match's link follows the view: a style chosen after the search is in it
    await page.getByTestId('net-band').getByRole('button', { name: 'SBGN', exact: true }).click()
    await expect(second).toHaveAttribute('href', '#/model/run-open-2?entity=P10001-T-9-phospho&style=sbgn&sim=2')
    const at = await onLine(second)
    await page.mouse.move(at.x, at.y)
    await expect(tip).toHaveText(/^similar: GENEP1 T9 phospho · Synthetic2026_atlas_open · distance 0\.07419 \(unscaled\) · compared 0–240 min\s*model curve of run-open-2, fold change \(phospho\); the distance is on that value type, whatever the card’s scale$/)
    await page.mouse.move(0, 0)
    await expect(tip).toHaveCount(0)
    await page.mouse.click(at.x, at.y)
    await expect.poll(() => link(page)).toBe('#/model/run-open-2?entity=P10001-T-9-phospho&style=sbgn&sim=2')
    await answered(page)
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP1')
    // a measured match opens its study
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?sim=1:measured`)
    const m = page.getByTestId('card').first().getByTestId('sim-line')
    await expect(m).toHaveCount(1)
    await expect(m).toHaveAttribute('href', /^#\/study\//)
    const on = await onLine(m)
    await page.mouse.click(on.x, on.y)
    await expect.poll(() => link(page)).toMatch(/^#\/study\/Synthetic2026_atlas_/)
  })

  test('with your change the model pool searches it live; a kinase card says why it has none', async ({ page, go }) => {
    await go(`${MODEL}?sim=5&x=${KNOCKOUT}`)
    await answered(page)
    const card = page.getByTestId('card').first()
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M/)
    await expect(card.getByTestId('card-note')).toContainText('similar model curves: to your change, searched live with atlas-core’s kernels; 4 of 5: only 4 curves can be compared with it')
    await expect(card.getByTestId('sim-line')).toHaveCount(4)
    await expect(card.getByTestId('sim-line').first()).toHaveAttribute('data-via', 'live')
    // measured: from the index, whatever the change
    await page.getByTestId('sim').getByRole('button', { name: 'measured', exact: true }).click()
    await expect(card.getByTestId('sim-line')).toHaveCount(5)
    await expect(card.getByTestId('sim-line').first()).toHaveAttribute('data-via', 'index')
    // the kinase: no entity of the export, so no curve of the index
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?entity=K10001&sim=5:both`)
    await expect(page.getByTestId('entity-name')).toHaveText('K10001')
    const k = page.getByTestId('card').first()
    await expect(k.getByTestId('card-note')).toContainText('no similar model curve: this node has no entity of the export (a kinase’s or a TF’s activity)')
    await expect(k.getByTestId('card-note')).toContainText('no similar measured curve: this node has no entity of the export (a kinase’s or a TF’s activity), so it has no measured curve')
    await expect(page.getByTestId('sim-line')).toHaveCount(0)
  })

  // as the axe tests of atlas.spec.ts: locator waits only before axe (Firefox crashes in its evaluate after an `expect`)
  for (const scheme of ['light', 'dark'] as const)
    test(`the entity picker open, with options and with none, passes axe (${scheme})`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`/${String(info.project.metadata.query ?? '')}#${MODEL}`)
      await settledWithoutExpect(page)
      await page.locator(`html[data-theme=${scheme}]`).waitFor()
      await page.getByTestId('entity-picker').click()
      await page.getByTestId('entity-search').waitFor()
      const axe = async () => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)
      const withOptions = await axe()
      await page.getByTestId('entity-search').fill('no such entity')
      await page.getByTestId('entity-none').waitFor()
      const withNone = await axe()
      expect({ withOptions, withNone }).toEqual({ withOptions: [], withNone: [] })
    })

  for (const scheme of ['light', 'dark'] as const)
    test(`top 5 of both kinds with the band open passes axe (${scheme})`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`/${String(info.project.metadata.query ?? '')}#${MODEL}?sim=5:both&net=open`)
      await settledWithoutExpect(page)
      await page.locator(`html[data-theme=${scheme}]`).waitFor()
      await page.getByTestId('net-sim').waitFor()
      await page.locator('[data-testid=card] [data-testid=sim-line]').first().waitFor()
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
    })

  test('with the curves folded the band keeps its bright nodes and its words', async ({ page, go }) => {
    await go(`${MODEL}?plots=closed&net=open&sim=5`)
    await answered(page)
    await expect(page.getByTestId('card')).toHaveCount(0)
    await expect(page.getByTestId('net-sim')).toHaveText('similar, top 5: the cards’ nodes and this model’s nodes of their matches stay bright; the rest is dimmed')
    for (const k of [...BANDS_OWN, 'site:P10002_Y_3']) await expect(node(page, k)).toHaveAttribute('opacity', '1')
    for (const k of ['kinase:K10001', 'tf:T10001']) await expect(node(page, k)).toHaveAttribute('opacity', '0.35')
    // opened again: the same, with the lines on the cards
    await page.getByTestId('plots-toggle').click()
    await expect(page.getByTestId('card').first().getByTestId('sim-line')).toHaveCount(4)
    await expect(node(page, 'kinase:K10001')).toHaveAttribute('opacity', '0.35')
  })

  test('a slider held starts no live search; letting it go starts one', async ({ page, go }) => {
    await go(`${MODEL}?sim=5`)
    await answered(page)
    const card = page.getByTestId('card').first()
    await expect(card.getByTestId('sim-line')).toHaveCount(4)
    const knobs = page.getByTestId('knobs')
    await knobs.getByRole('tab', { name: 'Parameters' }).click()
    const slider = knobs.getByRole('slider', { name: 'Dp_i[P10001_S_5]' })
    await slider.scrollIntoViewIfNeeded()
    const b = (await slider.boundingBox())!
    const at = b.x + 8 + ((b.width - 16) * Number(await slider.inputValue())) / 1000, y = b.y + b.height / 2
    await page.mouse.move(at, y)
    await page.mouse.down()
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(at - 8 * i, y)
      await page.waitForTimeout(40)
    }
    // held: your change is drawn, and its search waits for the slider
    await expect(card.locator('path.changed')).toHaveAttribute('d', /^M/)
    await expect(card.getByTestId('card-note')).toContainText('similar model curves: none yet for your change, which is searched after it is let go and simulated')
    await expect(card.getByTestId('sim-line')).toHaveCount(0)
    await page.mouse.up()
    await expect(card.getByTestId('card-note')).toContainText('similar model curves: to your change, searched live with atlas-core’s kernels')
    await expect(card.getByTestId('sim-line').first()).toHaveAttribute('data-via', 'live')
  })

  test('in the Δ view no match is drawn, and the control says why', async ({ page, go }) => {
    const DOSE = x(['dose', ['inhibit', 'K10001', 0.8]])
    await go(`${MODEL}?sim=5&x=${DOSE}&dd=1`)
    await answered(page)
    await expect(page.getByTestId('card').first().getByTestId('delta-axis')).toBeVisible()
    await expect(page.getByTestId('sim-why')).toHaveText('Similar curves are not drawn in the Δ view: Δ is the dose response’s change from as fitted, not a curve to compare.')
    await expect(page.getByTestId('sim-line')).toHaveCount(0)
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?sim=5&x=${DOSE}`)
    await expect(page.getByTestId('card').first().getByTestId('sim-line')).toHaveCount(4)
    await expect(page.getByTestId('sim-why')).toHaveCount(0)
  })
})
