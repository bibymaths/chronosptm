// The Explorer's model switcher, its Model card and its Data sources, over the demo snapshot (invented data): the
// study's models with their distance to measured (runs/distances.json, null is "no distance", never 0); a switch that
// keeps the entity and leaves the change behind, with a notice; every file of the model with its sha256 and a download;
// how the model was checked; and one Data sources drawer per page, with the licences and cite links the Model page's
// missing footer would have had.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { DISTANCE_WORDS } from '../../src/lib/data/words'
import { test, expect, settledWithoutExpect, clean } from './fixtures'
import { MIDNIGHT, SLATE } from '../tokens'

const MODEL = '/model/run-open-1'
const STUDY = 'Synthetic2026_atlas_open'
const x = (...items: unknown[]) => encodeURIComponent(JSON.stringify(items))
const KNOCKOUT = x(['knockout', 'K10001'])
const json = (path: string) => JSON.parse(readFileSync(`dist/data/${path}`, 'utf8'))
const atlas = json('atlas.json') as { files: { path: string; sha256: string; bytes: number; kind: string }[]; licences: { scope: string; key: string; license: string | null; doi: string | null }[]; sources: Record<string, Record<string, unknown>> }
const distances = json('runs/distances.json') as { runs: { run_id: string; study_key: string; total: { rss: number | null; n: number } }[] }
/** distance.ts fmtDistance (it cannot be imported here: its imports use Svelte's runes): 3 significant digits */
const fmtDistance = (rss: number) => (rss !== 0 && Math.abs(rss) < 1e-3 ? rss.toExponential(2) : String(+rss.toPrecision(3)))
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash)
/** The engine has answered: a simulation, or the stored curves when the model does not run here. */
const answered = (page: Page) => expect(page.getByTestId('engine-status')).toHaveText(/simulated by the atlas|stored trajectories/)
/** No words that say a file read from this browser's store was checked now: it was checked when it was downloaded. */
const READ = /^(downloaded and checked against its sha256|from this browser’s store \((OPFS|Cache Storage)\), verified when downloaded|not read in this visit)$/
/** A drawer's or menu's words read as words: one space each side of every "·", and no ".;" */
async function spaced(page: Page, testid: string) {
  const text = (await page.getByTestId(testid).textContent()) ?? ''
  expect(text).toContain('·')
  expect(text.match(/.{0,24}(\S·|·\S| {2}·|· {2}).{0,24}/g), `${testid}: a "·" without one space each side`).toBeNull()
  expect(text.match(/.{0,24}\.;.{0,24}/g), `${testid}: ".;"`).toBeNull()
}

/** One of the snapshot's JSON files changed (atlas.json then lists its new sha256, as a snapshot sealed that way would);
 *  the service worker is blocked where this is used, so every file comes from the routes. */
async function patchJson(page: Page, path: string, change: (p: any) => void) {
  const v = json(path)
  change(v)
  const body = Buffer.from(JSON.stringify(v))
  const sha256 = createHash('sha256').update(body).digest('hex')
  await page.route('**/data/atlas.json', async (route) => {
    const res = await route.fetch()
    const a = await res.json()
    Object.assign(a.files.find((f: { path: string }) => f.path === path), { sha256, bytes: body.byteLength })
    await route.fulfill({ response: res, body: JSON.stringify(a) })
  })
  await page.route(`**/data/${path}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }))
}

test.describe('the model switcher', () => {
  test('the switcher lists the study’s models with distances', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const button = page.getByTestId('model-switcher')
    await expect(button).toHaveText(/^Model 1 of 2\b/)
    await expect(button).toBeEnabled()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    const menu = page.getByTestId('model-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toContainText(`Models of ${STUDY}`)
    // the distance is the atlas's own, in words
    await expect(menu).toContainText(DISTANCE_WORDS)
    const items = menu.getByTestId('model-item')
    const ours = distances.runs.filter((r) => r.study_key === STUDY)
    await expect(items).toHaveCount(ours.length)
    for (const [i, r] of ours.entries()) {
      const item = items.nth(i)
      await expect(item).toContainText(r.run_id)
      await expect(item.getByTestId('model-distance')).toHaveText(`distance to measured: ${fmtDistance(r.total.rss!)} (${r.total.n} points)`)
    }
    // this one is the current page; the other links to its model, at the entity shown here
    await expect(items.first()).toHaveAttribute('aria-current', 'page')
    await expect(items.first()).toContainText('this one')
    await expect(items.nth(1)).not.toHaveAttribute('aria-current', 'page')
    await expect(items.nth(1)).toHaveAttribute('href', '#/model/run-open-2?entity=P10001')
    // where each other model opens, said of that model; nothing of the page itself
    await expect(items.nth(1).getByTestId('model-opens')).toHaveText('opens at GENEP1')
    await expect(items.first().getByTestId('model-opens')).toHaveCount(0)
    await expect(menu.locator('.mh')).toHaveText(`Models of ${STUDY}`)
    await spaced(page, 'model-menu')
    // Escape closes it and gives the focus back; so does a click outside
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(button).toBeFocused()
    await button.click()
    await expect(menu).toBeVisible()
    await page.getByTestId('transport').click({ position: { x: 5, y: 5 } })
    await expect(menu).toHaveCount(0)
    await clean(page)
  })

  test('choosing a model keeps the entity and the view, leaves the change behind and says so; Back returns to it', async ({ page, go }) => {
    await go(`${MODEL}?entity=P10002&net=open&x=${KNOCKOUT}`)
    await answered(page)
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
    await page.getByTestId('model-switcher').click()
    await page.getByTestId('model-menu').getByRole('link', { name: /run-open-2/ }).click()
    await expect.poll(() => hash(page)).toBe('#/model/run-open-2?entity=P10002&net=open')
    await answered(page)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('run-open-2')
    await expect(page.getByTestId('model-switcher')).toHaveText(/^Model 2 of 2\b/)
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
    await expect(page.getByTestId('net-cascade')).toBeVisible()
    const notice = page.getByTestId('switched')
    await expect(notice).toContainText('Your change to run-open-1 (1 knob) was left behind: a change is made on one model’s knobs.')
    await expect(page.getByTestId('knobs').getByRole('tab', { name: /Changes/ })).toHaveText('Changes')
    // the change was not lost: Back returns to it, and the notice goes
    await page.goBack()
    await expect.poll(() => hash(page)).toBe(`#/model/run-open-1?entity=P10002&net=open&x=${decodeURIComponent(KNOCKOUT)}`)
    await answered(page)
    await expect(page.getByTestId('switched')).toHaveCount(0)
    await expect(page.getByTestId('knobs').getByRole('tab', { name: /Changes/ })).toHaveText('Changes1')
    // from Changed: the other model opens at Chosen (with your change left behind, Changed would have no card)
    await page.getByRole('button', { name: 'Changed', exact: true }).click()
    await expect.poll(() => hash(page)).toContain('view=changed')
    await page.getByTestId('model-switcher').click()
    await expect(page.getByTestId('model-menu').getByRole('link', { name: /run-open-2/ })).toHaveAttribute('href', '#/model/run-open-2?entity=P10002&net=open')
    await page.keyboard.press('Escape')
    // with no change, a switch says nothing
    await go(MODEL)
    await page.getByTestId('model-switcher').click()
    await page.getByTestId('model-menu').getByRole('link', { name: /run-open-2/ }).click()
    // the entity shown (the model's first) is kept, so the other model opens at it
    await expect.poll(() => hash(page)).toBe('#/model/run-open-2?entity=P10001')
    await answered(page)
    await expect(page.getByTestId('switched')).toHaveCount(0)
    await clean(page)
  })

  test('the breadcrumb leads to Home and the model’s study; the model is the current page', async ({ page, go }) => {
    await go(`${MODEL}?net=open`)
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' })
    await expect(crumbs.getByRole('link')).toHaveCount(2)
    await expect(crumbs.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '#/')
    await expect(crumbs.getByRole('link', { name: STUDY })).toHaveAttribute('href', `#/study/${STUDY}`)
    await expect(crumbs.locator('[aria-current=page]')).toHaveText('model')
    await expect(page.locator('a[href^="#/run/"]')).toHaveCount(0)
  })
})

test.describe('the model switcher, a run without a distance', () => {
  test.use({ serviceWorkers: 'block' })
  test('each model says where it opens: at the entity, at its site, or at its first entity when it lacks the one shown', async ({ page, go }) => {
    // run-open-2 without GENEP2 (P10002) and its site: its page opens at its first entity and says so
    await patchJson(page, 'runs/run-open-2/engine/knobs.json', (k) => {
      k.genes = k.genes.filter((g: { id: string }) => g.id !== 'P10002')
      k.sites = k.sites.filter((x: { gene: string }) => x.gene !== 'P10002')
      k.edges = k.edges.filter((e: { to: string; from: string }) => !e.to.startsWith('P10002') && e.from !== 'P10002')
    })
    await go(`${MODEL}?entity=P10002`)
    await answered(page)
    await page.getByTestId('model-switcher').click()
    const other = page.getByTestId('model-menu').getByTestId('model-item').nth(1)
    await expect(other.getByTestId('model-opens')).toHaveText('opens at GENEP1 (GENEP2 is not in this model)')
    // the site of a gene it has: said with the site
    await page.keyboard.press('Escape')
    await page.evaluate(() => (location.hash = '#/model/run-open-1?entity=P10001-S-5-phospho'))
    await expect(page).toHaveURL(/entity=P10001-S-5-phospho/)
    await page.getByTestId('model-switcher').click()
    await expect(other.getByTestId('model-opens')).toHaveText('opens at GENEP1, site S_5')
  })

  test('null is no distance, never 0', async ({ page, go }) => {
    await patchJson(page, 'runs/distances.json', (d) => {
      const r = d.runs.find((x: { run_id: string }) => x.run_id === 'run-open-2')
      r.total = { ...r.total, rss: null, n: 0 }
    })
    await go(MODEL)
    await page.getByTestId('model-switcher').click()
    const items = page.getByTestId('model-menu').getByTestId('model-item')
    await expect(items.nth(1).getByTestId('model-distance')).toHaveText('distance to measured: none (nothing was compared)')
    await expect(items.nth(0).getByTestId('model-distance')).toHaveText(/^distance to measured: \d/)
  })
  test("a model whose parity failed is 'stored curves only' in the switcher too, by Study's rule, with the reason", async ({ page, go }) => {
    await patchJson(page, 'runs/run-open-2/engine/parity.json', (p) => Object.assign(p, { reproduces: false, reason: 'invented for this test.' }))
    await go(MODEL)
    await page.getByTestId('model-switcher').click()
    const items = page.getByTestId('model-menu').getByTestId('model-item')
    const badge = items.nth(1).locator('.badge')
    await expect(badge).toHaveText('stored curves only')
    await expect(badge).toHaveAttribute('title', 'the atlas’s compiled model did not reproduce the run’s stored trajectories (engine/parity.json): invented for this test')
    await expect(items.nth(0).locator('.badge')).toHaveCount(0)
  })
})

// the switcher's other three reasons for no distance, each in words
test.describe('the model switcher, without runs/distances.json as it should be', () => {
  test.use({ serviceWorkers: 'block' })
  const distancesOf = async (page: Page, go: (r: string) => Promise<void>) => {
    await go(MODEL)
    await page.getByTestId('model-switcher').click()
    return page.getByTestId('model-menu').getByTestId('model-item').nth(1).getByTestId('model-distance')
  }
  test('a run it does not list', async ({ page, go }) => {
    await patchJson(page, 'runs/distances.json', (d) => (d.runs = d.runs.filter((r: { run_id: string }) => r.run_id !== 'run-open-2')))
    await expect(await distancesOf(page, go)).toHaveText('distance to measured: none (runs/distances.json does not list it)')
  })
  test('a snapshot without it', async ({ page, go }) => {
    await page.route('**/data/atlas.json', async (route) => {
      const res = await route.fetch()
      const a = await res.json()
      a.files = a.files.filter((f: { path: string }) => f.path !== 'runs/distances.json')
      await route.fulfill({ response: res, body: JSON.stringify(a) })
    })
    await expect(await distancesOf(page, go)).toHaveText('distance to measured: none (the snapshot has no runs/distances.json)')
  })
  test('a copy that does not match its sha256 is refused', async ({ page, go }) => {
    await page.route('**/data/runs/distances.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"runs": []}' }))
    await expect(await distancesOf(page, go)).toHaveText('distance to measured: none (runs/distances.json could not be read)')
  })
})

// a stale line: where another model opens follows the entity, also while the list is open
test('the switcher says where a model opens for the entity shown now, not the one shown when it opened', async ({ page, go }) => {
  await go(`${MODEL}?entity=P10001`)
  await answered(page)
  await page.getByTestId('model-switcher').click()
  const opens = page.getByTestId('model-menu').getByTestId('model-item').nth(1).getByTestId('model-opens')
  await expect(opens).toHaveText('opens at GENEP1')
  await page.evaluate(() => (location.hash = '#/model/run-open-1?entity=P10002'))
  await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
  await expect(page.getByTestId('model-menu')).toBeVisible()
  await expect(opens).toHaveText('opens at GENEP2')
})

// Safari does not focus a button it clicks: the drawer gives the focus back to the button clicked all the same
test('a drawer opened by a click that moved no focus gives the focus to its button', async ({ page, go }) => {
  await go(MODEL)
  await answered(page)
  for (const id of ['model-card', 'data-sources-open']) {
    const button = page.getByTestId(id)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await button.dispatchEvent('click')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button).toBeFocused()
  }
})

test.describe('the model card', () => {
  test('the model card lists every file with its sha256', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    const button = page.getByTestId('model-card')
    await expect(button).toBeEnabled()
    await button.click()
    // rooted at the drawer's test id (a role and name read before the many reads below crashed Firefox's page)
    const card = page.getByTestId('model-card-drawer')
    await expect(card).toBeVisible()
    await expect(card).toHaveAccessibleName('Model card')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    // fit, as the run card states it
    const fit = card.getByTestId('card-fit')
    await expect(fit.getByTestId('fit-words')).toHaveText('converged')
    await expect(fit).toContainText('not stated: the run card (RUN_CARD.json) states no objective')
    // provenance
    const prov = card.getByTestId('card-provenance')
    await expect(prov).toContainText('PhosKinTime 0.7.2')
    await expect(prov).toContainText('52ee315197f73121a67df38d63e50d3d33889af3')
    await expect(prov.locator('dd').nth(1)).toHaveText('2026-01-01 · run card version 4')
    await expect(prov).toContainText('run run-open-1: licence CC-BY-4.0')
    // how the model was checked: parity.json, in words
    const parity = json('runs/run-open-1/engine/parity.json')
    const checked = card.getByTestId('card-parity')
    await expect(checked.getByTestId('parity-result')).toHaveText('the compiled model reproduces the run’s stored trajectories within the tolerance below')
    // that the Explorer simulates it is said only of a browser that runs it, as this one does
    await expect(checked.getByTestId('parity-here')).toHaveText('this browser runs the compiled model: the Explorer’s curves are simulated by the atlas (sbmlsim-core 0.106.0)')
    await expect(checked).toContainText(`${parity.n_compared} points compared, ${parity.n_failed} outside the tolerance`)
    // parity.json's own rule, verbatim, then its numbers; the worst point's time in the run's unit
    await expect(checked.getByTestId('parity-rule')).toHaveText(parity.rule)
    await expect(checked).toContainText('factor 100, atol 1e-8, rtol 1e-8')
    await expect(checked).toContainText(`t = ${parity.worst.time} min (bound`)
    await expect(checked).toContainText('sbmlsim-core 0.106.0')
    await expect(checked).toContainText('computed by the atlas (parity of the engine)')
    // every file of the run, as atlas.json lists it: its sha256, and a download of the file as stored
    const files = atlas.files.filter((f) => f.path.startsWith('runs/run-open-1/'))
    expect(files.length).toBeGreaterThan(25)
    const rows = card.getByTestId('file-row')
    await expect(rows).toHaveCount(files.length)
    for (const f of files) {
      const row = card.locator(`[data-testid=file-row][data-path="${f.path}"]`)
      await expect(row, f.path).toContainText(f.sha256)
      await expect(row, f.path).toContainText(f.kind)
      const link = row.getByRole('link', { name: /^Download/ })
      await expect(link, f.path).toHaveAttribute('href', `./data/${f.path}`)
      // petab/v1 and v2 share file names: those are downloaded with their folder in the name
      const rel = f.path.slice('runs/run-open-1/'.length)
      const twice = atlas.files.filter((x) => x.path.startsWith('runs/run-open-1/') && x.path.split('/').pop() === f.path.split('/').pop()).length > 1
      await expect(link, f.path).toHaveAttribute('download', twice ? rel.replaceAll('/', '_') : f.path.split('/').pop()!)
      await expect(row.getByTestId('file-read'), f.path).toHaveText(READ)
    }
    // the files the Explorer read are said to be read
    await expect(card.locator('[data-path="runs/run-open-1/engine/knobs.json"]').getByTestId('file-read')).not.toHaveText('not read in this visit')
    // a download is the file as stored: its sha256 is the one listed
    const xml = files.find((f) => f.path === 'runs/run-open-1/model.xml')!
    const [download] = await Promise.all([page.waitForEvent('download'), card.locator(`[data-path="${xml.path}"]`).getByRole('link', { name: /^Download/ }).click()])
    expect(createHash('sha256').update(readFileSync((await download.path())!)).digest('hex')).toBe(xml.sha256)
    // the bundle, to open in phoskintime-vis; the run's texts as they are
    await expect(card.getByTestId('card-bundle')).toContainText('study_reference.pkt.zip')
    const texts = card.getByTestId('card-texts')
    await texts.getByText('mechanism_a.toml', { exact: true }).click()
    await expect(texts.getByTestId('text-mechanism')).toHaveText(readFileSync('dist/data/runs/run-open-1/mechanism_a.toml', 'utf8'))
    await card.getByRole('button', { name: 'Close the model card' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button).toBeFocused()
    // Escape closes it too
    await button.click()
    await expect(card).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button).toBeFocused()
    await clean(page)
  })
})

test.describe('data sources', () => {
  test('data sources open once per page', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    // one drawer on the page, open or not
    await expect(page.getByTestId('data-sources')).toHaveCount(1)
    const open = page.getByTestId('data-sources-open')
    await expect(open).toBeEnabled()
    await open.click()
    const ds = page.getByRole('dialog', { name: 'Data sources' })
    await expect(ds).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(page.getByTestId('data-sources')).toHaveCount(1)
    // this model's data: its study's, its run's and the networks' licence records, as atlas.json states them
    const records = ds.getByTestId('licence-record')
    for (const [scope, key] of [['study', STUDY], ['run', 'run-open-1'], ['network', 'network-open']]) {
      const l = atlas.licences.find((r) => r.scope === scope && r.key === key)!
      const rec = records.filter({ hasText: `${scope} ${key}` })
      await expect(rec, `${scope} ${key}`).toHaveCount(1)
      await expect(rec).toContainText(`licence ${l.license}`)
      if (l.doi) await expect(rec.getByRole('link', { name: `doi:${l.doi}` })).toHaveAttribute('href', `https://doi.org/${l.doi}`)
    }
    // where the snapshot comes from: every source of atlas.json, with its version and commit
    const sources = ds.getByTestId('source')
    await expect(sources).toHaveCount(Object.keys(atlas.sources).length)
    await expect(sources.filter({ hasText: 'phoskintime_models' })).toContainText(String(atlas.sources.phoskintime_models.commit))
    // the licences and cite links of the site's footer, which the Model page has none of
    await expect(ds.getByRole('link', { name: 'Third-party licences' })).toHaveAttribute('href', './THIRD_PARTY-LICENSES.txt')
    await expect(ds.getByRole('link', { name: 'CITATION.cff' })).toHaveAttribute('href', './data/CITATION.cff')
    await expect(ds).toContainText('The site is MIT-licensed')
    // the files this visit read, each with its sha256 and how it was read (never "verified now")
    const read = ds.getByTestId('read-row')
    expect(await read.count()).toBeGreaterThan(5)
    const knobs = read.filter({ hasText: 'runs/run-open-1/engine/knobs.json' })
    await expect(knobs).toContainText(atlas.files.find((f) => f.path === 'runs/run-open-1/engine/knobs.json')!.sha256)
    // (allTextContents under a getByRole('dialog', { name }) locator crashes Firefox's content process under the test
    // runner, every time; under the drawer's test id it does not)
    for (const w of await page.getByTestId('data-sources').getByTestId('file-read').allTextContents()) expect(w).toMatch(READ)
    // closed, and opened again: still the one drawer
    await ds.getByRole('button', { name: 'Close data sources' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(open).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(ds).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // the Model card and Data sources are never open together
    await page.getByTestId('model-card').click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await open.click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(page.getByTestId('data-sources')).toHaveCount(1)
    await clean(page)
  })
})

// the derived (ptmcurve) curve is drawn behind its chip: then the drawer lists its source's licence record and the
// sha256 of every file of it, and only then
test('the derived (ptmcurve) curves a page draws have their licence record in its Data sources', async ({ page, go }) => {
  const source = json('derived/sources.json').sources.find((x: { study_key: string | null }) => x.study_key === STUDY) as { key: string; files: { path: string; sha256: string }[] }
  const licence = atlas.licences.find((l) => l.scope === 'study' && l.key === STUDY)!
  await go(MODEL)
  await answered(page)
  const open = page.getByTestId('data-sources-open')
  const drawer = page.getByTestId('data-sources')
  await open.click()
  await expect(drawer.getByTestId('licence-record').first()).toBeVisible()
  await expect(drawer.getByTestId('derived-record')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('derived-toggle').check()
  await expect(page.getByTestId('card').first().getByTestId('legend')).toContainText('derived (ptmcurve)')
  await open.click()
  const record = drawer.getByTestId('derived-record')
  await expect(record).toHaveCount(1)
  await expect(record).toContainText(`derived (ptmcurve) ${source.key}`)
  await expect(record).toContainText(`from study ${STUDY}`)
  await expect(record).toContainText(`licence ${licence.license}`)
  expect(source.files.length).toBeGreaterThan(0)
  for (const f of source.files) {
    await expect(record).toContainText(f.path)
    await expect(record).toContainText(f.sha256)
  }
  await clean(page)
})

// Similar: top k draws curves of other studies and runs: the drawer lists their licence records and the files they were
// read from, while their lines are drawn
test('the similar curves a page draws have their sources’ licence records in its Data sources', async ({ page, go }) => {
  const SECOND = 'Synthetic2026_atlas_second'
  const licence = atlas.licences.find((l) => l.scope === 'study' && l.key === SECOND)!
  const listed = json('atlas.json').files as { path: string; sha256: string }[]
  await go(`${MODEL}?sim=20:measured`)
  await answered(page)
  const card = page.getByTestId('card').first()
  await expect(card.getByTestId('sim-line').first()).toBeVisible()
  const open = page.getByTestId('data-sources-open')
  const drawer = page.getByTestId('data-sources')
  const records = drawer.getByTestId('licence-record')
  await open.click()
  const second = records.filter({ hasText: `study ${SECOND}:` })
  await expect(second).toHaveCount(1)
  await expect(second).toContainText(`licence ${licence.license}`)
  // as fitted, measured: answered from the precomputed index, so its neighbour lists (topk.i32) and distances (topk.f32) too
  for (const path of ['similarity/index.json', 'similarity/rows-0000.f32', 'similarity/topk.i32', 'similarity/topk.f32'])
    await expect(second).toContainText(`${path} · sha256 ${listed.find((f) => f.path === path)!.sha256}`)
  // the page's own study first, each study once
  await expect(records.first()).toContainText(`study ${STUDY}:`)
  await expect(records.filter({ hasText: `study ${STUDY}:` })).toHaveCount(1)
  await clean(page)
  await page.keyboard.press('Escape')
  await page.getByTestId('sim').getByRole('button', { name: 'off', exact: true }).click()
  await expect(page.getByTestId('sim-line')).toHaveCount(0)
  await open.click()
  await expect(records.first()).toBeVisible()
  await expect(records.filter({ hasText: SECOND })).toHaveCount(0)
  await expect(drawer).not.toContainText('similar curve')
})

test.describe('the words of the drawers', () => {
  test('a source’s API version is “API <v>”, never its version; one space each side of every “·”', async ({ page, go }) => {
    await go(MODEL)
    await answered(page)
    await page.getByTestId('data-sources-open').click()
    const sources = page.getByTestId('data-sources').getByTestId('source')
    const api = String(atlas.sources.chronosptm.api_version)
    const chronosptm = sources.filter({ has: page.locator('b', { hasText: /^chronosptm$/ }) })
    await expect(chronosptm).toContainText(`chronosptm · API ${api} · sha256 ${String(atlas.sources.chronosptm.sha256)}`)
    await expect(chronosptm).not.toContainText(`chronosptm ${api}`)
    // a source with a version keeps it, by its name
    const alignwave = sources.filter({ has: page.locator('b', { hasText: /^alignwave$/ }) })
    await expect(alignwave).toContainText(`alignwave ${String(atlas.sources.alignwave.version)} (tag ${String(atlas.sources.alignwave.tag)}) · commit ${String(atlas.sources.alignwave.commit)} · source`)
    const run = page.getByTestId('data-sources').getByTestId('licence-record').filter({ hasText: 'run run-open-1' })
    await expect(run).toContainText('licence CC-BY-4.0 · attribution: Invented data for the atlas tests; no source article. · doi:10.0000/invented-atlas')
    await spaced(page, 'data-sources')
    await page.keyboard.press('Escape')
    await page.getByTestId('model-card').click()
    await expect(page.getByTestId('card-provenance')).toBeVisible()
    await spaced(page, 'model-card-drawer')
    await clean(page)
  })
})

test.describe('the dialogs’ backdrop', () => {
  for (const scheme of ['light', 'dark'] as const)
    test(`the backdrop is the theme’s scrim token (${scheme})`, async ({ page, go }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await go(MODEL)
      await expect(page.locator(`html[data-theme=${scheme}]`)).toHaveCount(1)
      await answered(page)
      // a colour as the browser computes it: the token's value (tests/tokens.ts) and the token itself (atlas.css)
      const computed = (c: string) => page.evaluate((c) => {
        const p = document.createElement('div')
        p.style.backgroundColor = c
        document.body.append(p)
        const v = getComputedStyle(p).backgroundColor
        p.remove()
        return v
      }, c)
      const want = await computed((scheme === 'light' ? SLATE : MIDNIGHT).scrim)
      expect(await computed('var(--atlas-scrim)')).toBe(want)
      const backdrop = (sel: string) => page.locator(sel).evaluate((d) => getComputedStyle(d, '::backdrop').backgroundColor)
      // the Model card's drawer, the keyboard help and the command palette
      await page.getByTestId('model-card').click()
      await expect(page.getByTestId('model-card-drawer')).toHaveAttribute('open', '')
      expect(await backdrop('[data-testid=model-card-drawer]')).toBe(want)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.locator('main h1').click()
      await page.keyboard.press('?')
      await expect(page.locator('dialog[aria-labelledby=help-title]')).toHaveAttribute('open', '')
      expect(await backdrop('dialog[aria-labelledby=help-title]')).toBe(want)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+k')
      await expect(page.getByTestId('palette')).toHaveAttribute('open', '')
      expect(await backdrop('[data-testid=palette]')).toBe(want)
      await page.keyboard.press('Escape')
      await clean(page)
    })
})

test.describe('the simulation’s failure line', () => {
  test.use({ serviceWorkers: 'block' })
  test('a new simulation clears the line of the one that failed', async ({ page, go }) => {
    // a hold on the workers: while it is on, a simulation posted is never answered (it stays "being simulated")
    await page.addInitScript(() => {
      const w = window as unknown as { hold: boolean }
      w.hold = false
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (this: Worker, m: unknown, t?: Transferable[] | StructuredSerializeOptions) {
        if (w.hold && (m as { type?: string } | null)?.type === 'simulatePrepared') return
        return post.call(this, m, t as StructuredSerializeOptions)
      } as typeof post
    })
    // 40 steps between outputs: not enough for an inhibition that starts at t = 30 (model.spec.ts, a solver stop)
    await patchJson(page, 'runs/run-open-1/engine/parity.json', (p) => (p.settings.maximum_num_steps = 40))
    await go(`${MODEL}?x=${x(['inhibit', 'K10001', 1, 30, 60])}`)
    await expect(page.getByTestId('sim-failure')).toHaveText(/^The solver stopped at t = 30\.6 min: /)
    await page.getByRole('button', { name: 'Changed', exact: true }).click()
    await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toContain('view=changed')
    const empty = page.getByRole('region', { name: 'Curve cards' }).locator('p.empty')
    await expect(empty).toHaveText('Your change could not be simulated: the note above says why.')
    // the next change starts (and is held): the failure of the last one is no longer said
    await page.evaluate(() => ((window as unknown as { hold: boolean }).hold = true))
    // the link holds the cards shown (view=changed), as a shared one does
    await page.evaluate((h) => (location.hash = h), `#${MODEL}?view=changed&x=${x(['d5'])}`)
    await expect(page.getByTestId('net-changes')).toHaveText('1 change')
    await expect(page.getByTestId('sim-failure')).toHaveCount(0)
    await expect(empty).toHaveText('Your change is being simulated…')
  })
})

// Firefox under the test runner crashes in axe's evaluate once an `expect` has run on the page (atlas.spec.ts), so the
// drawers are opened with locator actions and waits only.
test.describe('accessibility of the drawers (axe)', () => {
  for (const scheme of ['light', 'dark'] as const)
    for (const [name, button] of [['switcher', 'model-switcher'], ['model card', 'model-card'], ['data sources', 'data-sources-open']] as const) {
      test(`${name} open (${scheme})`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto(`/${String(info.project.metadata.query ?? '')}#${MODEL}`)
        await settledWithoutExpect(page)
        await page.locator(`html[data-theme=${scheme}]`).waitFor()
        await page.waitForFunction(() => /simulated by the atlas|stored trajectories/.test(document.querySelector('[data-testid=engine-status]')?.textContent ?? ''))
        await page.getByTestId(button).click()
        await page.locator(name === 'switcher' ? '[data-testid=model-menu]' : 'dialog[open]').waitFor()
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
        expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
      })
    }
})
