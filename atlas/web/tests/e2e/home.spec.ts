// Home over the demo snapshot (invented data): its search over the studies, models and entities (an entity opens the
// Explorer of the model that fits it, bestModelFor), what the snapshot holds, its studies, "Cite this snapshot", the
// footer, and the Data sources drawer with every licence record, what was left out and why, and whether this browser
// is cross-origin isolated.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, clean, settledWithoutExpect } from './fixtures'

const json = (path: string) => JSON.parse(readFileSync(`dist/data/${path}`, 'utf8'))
const atlas = json('atlas.json') as {
  snapshot: string
  sections: Record<string, Record<string, number | string | null>>
  left_out: { section: string; count: number; reason: string }[]
  licences: { scope: string; key: string; license: string | null; doi: string | null }[]
  sources: Record<string, Record<string, unknown>>
  similarity: { pools: { kind: string; rows: number }[] } | null
}
const runs = (json('runs/runs.json') as { runs: { run_id: string; study_key: string }[] }).runs
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash)

test.describe('Home search', () => {
  test('search finds a study, a model and an entity; the entity opens the Explorer', async ({ page, go }) => {
    await go('/')
    const box = page.getByRole('searchbox', { name: 'Search studies, models and entities' })
    await expect(box).toHaveAttribute('data-testid', 'search')
    const results = page.getByTestId('search-results')
    await expect(results).toHaveCount(0)
    // a study, by its DOI
    await box.fill('10.0000/invented-atlas-2')
    const studies = results.getByTestId('hits-study')
    await expect(studies.getByRole('heading')).toHaveText('Studies')
    await expect(studies.getByRole('link')).toHaveCount(1)
    await expect(studies.getByRole('link')).toHaveAttribute('href', '#/study/Synthetic2026_atlas_second')
    await expect(studies.getByRole('link')).toContainText('Synthetic2026_atlas_second: invented for the atlas tests')
    await expect(results.getByTestId('hits-entity')).toHaveCount(0)
    await expect(results.getByTestId('hits-model')).toHaveCount(0)
    // a model, by its id: the first result, which Enter opens
    await box.fill('run-open-2')
    const models = results.getByTestId('hits-model')
    await expect(models.getByRole('heading')).toHaveText('Models')
    await expect(models.getByRole('link').first()).toHaveAttribute('href', '#/model/run-open-2')
    await expect(models.getByRole('link').first()).toContainText('model of Synthetic2026_atlas_open')
    await box.press('Enter')
    await expect.poll(() => hash(page)).toBe('#/model/run-open-2')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('run-open-2')
    await clean(page)
    // an entity, by its gene: each of its entities opens the Explorer of the model that fits it, at that entity
    await go('/')
    await box.fill('GENEP2')
    const entities = results.getByTestId('hits-entity')
    await expect(entities.getByRole('heading')).toHaveText('Entities · opens the Explorer of a model that fits it')
    const site = entities.getByRole('link', { name: /^GENEP2 Y3 phospho/ })
    await expect(site).toHaveAttribute('href', '#/model/run-open-1?entity=P10002-Y-3-phospho')
    await expect(site).toContainText('Explore in run-open-1')
    await expect(entities.getByRole('link', { name: /^GENEP2 \(P10002\)/ })).toHaveAttribute('href', '#/model/run-open-1?entity=P10002')
    // the models that fit it are found too, with what of it they fit
    await expect(models.getByRole('link')).toHaveCount(2)
    await expect(models.getByRole('link').first()).toContainText('fits GENEP2 (P10002), GENEP2 Y3 phospho')
    await site.click()
    await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10002-Y-3-phospho')
    await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
    await clean(page)
  })

  test('a model’s own entity is found by its id; an entity no model fits says so and leads nowhere', async ({ page, go }) => {
    await go('/')
    const box = page.getByTestId('search')
    const entities = page.getByTestId('search-results').getByTestId('hits-entity')
    // the model's kinase is not in search.json: runs.json's model_entities has it
    await box.fill('K10001')
    const kinase = entities.getByRole('link', { name: /^K10001/ })
    await expect(kinase).toHaveAttribute('href', '#/model/run-open-1?entity=K10001')
    await expect(kinase).toContainText('gene or kinase of a model')
    // a kinase of the network that no model has
    await box.fill('Z9ZZK6')
    const hit = entities.getByTestId('hit')
    await expect(hit).toHaveCount(1)
    await expect(hit).toContainText('MK (Z9ZZK6, kinase)')
    await expect(hit).toContainText('no model of this snapshot fits it')
    await expect(hit.getByRole('link')).toHaveCount(0)
    // its label says it is a kinase: the row does not say it again
    await expect(hit).not.toContainText(/kinase\)\s*kinase/)
    // nothing matches: it says so
    await box.fill('nothing-is-called-this')
    await expect(page.getByTestId('search-results')).toContainText('No study, model or entity matches')
    // the keyboard: down to the first result, Escape back to the box and the results close
    await box.fill('GENEP1 S5')
    await box.press('ArrowDown')
    await expect(entities.getByRole('link').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(box).toBeFocused()
    await expect(page.getByTestId('search-results')).toHaveCount(0)
    // the down arrow opens them again, and so does typing; a click outside (on the heading above) closes them
    await box.press('ArrowDown')
    await expect(page.getByTestId('search-results')).toBeVisible()
    await page.getByRole('heading', { level: 1 }).click()
    await expect(page.getByTestId('search-results')).toHaveCount(0)
    await box.press('End')
    await box.pressSequentially(' ')
    await expect(page.getByTestId('search-results')).toBeVisible()
    await clean(page)
  })

  test('an exact id leads, whatever its group: Enter opens the study its key names, and the palette lists it first', async ({ page, go }) => {
    await go('/')
    const key = 'Synthetic2026_atlas_open'
    // Home's search: the study's group first, and Enter opens the study
    const box = page.getByTestId('search')
    await box.fill(key)
    const results = page.getByTestId('search-results')
    await expect(results.getByTestId('hits-model').getByTestId('hit')).toHaveCount(2)
    await expect(results.locator('section').first()).toHaveAttribute('data-testid', 'hits-study')
    await box.press('Enter')
    await expect.poll(() => hash(page)).toBe(`#/study/${key}`)
    // the palette: the study first, before the two models whose words hold its key
    await page.getByTestId('open-palette').click()
    await page.getByTestId('palette-input').fill(key)
    const options = page.getByTestId('palette').getByRole('option')
    await expect(options.first()).toHaveText(`Study ${key}`)
    await expect(options.nth(1)).toContainText('Model run-open-')
    await clean(page)
  })

  test('one live region says how many results there are, and stays on the page', async ({ page, go }) => {
    await go('/')
    const status = page.getByTestId('search-status')
    await expect(status).toHaveAttribute('role', 'status')
    await expect(status).toHaveText('')
    const el = await status.elementHandle()
    const box = page.getByTestId('search')
    await box.fill('GENEP2')
    await expect(status).toHaveText('4 results')
    await box.fill('nothing-is-called-this')
    await expect(status).toHaveText('No study, model or entity matches “nothing-is-called-this”.')
    await box.press('Escape')
    await expect(status).toHaveText('')
    // the same element throughout
    expect(await el!.evaluate((e) => e.isConnected)).toBe(true)
    await expect(page.locator('[data-testid=search-status]')).toHaveCount(1)
    await clean(page)
  })
})

// A snapshot older than runs.json's model_entities: its runs have an engine, but runs.json does not list their models'
// entities. Served here by rewriting runs.json (and the sha256 atlas.json lists for it, as a snapshot sealed that way
// would); the service worker is blocked, so the page's own requests are the ones rewritten.
test.describe('an older snapshot, without model_entities', () => {
  test.use({ serviceWorkers: 'block' })
  test('an entity no model is found for says that is not known, not that no model fits it', async ({ page, go }) => {
    const changed = (() => {
      const r = json('runs/runs.json') as { runs: Record<string, unknown>[] }
      for (const run of r.runs) delete run.model_entities
      return Buffer.from(JSON.stringify(r))
    })()
    const listed = json('atlas.json') as { files: { path: string; bytes: number; sha256: string }[] }
    Object.assign(listed.files.find((f) => f.path === 'runs/runs.json')!, { bytes: changed.byteLength, sha256: createHash('sha256').update(changed).digest('hex') })
    await page.route(/\/data\/runs\/runs\.json(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: changed }))
    await page.route(/\/data\/atlas\.json(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(listed) }))
    await go('/')
    const box = page.getByTestId('search')
    const entities = page.getByTestId('search-results').getByTestId('hits-entity')
    await box.fill('Z9ZZK6')
    const hit = entities.getByTestId('hit')
    await expect(hit).toHaveCount(1)
    await expect(hit).toContainText('not known: this snapshot does not list the entities of run-open-1 and run-open-2')
    await expect(hit).not.toContainText('no model of this snapshot fits it')
    await expect(hit.getByRole('link')).toHaveCount(0)
    // a measured entity its fit joins to still opens its model
    await box.fill('GENEP2 Y3')
    await expect(entities.getByTestId('hit').first().getByRole('link')).toHaveAttribute('href', '#/model/run-open-1?entity=P10002-Y-3-phospho')
    await clean(page)
  })
})

test('the palette finds what Home’s search finds: an entity opens the Explorer of its model', async ({ page, go }) => {
  await go('/study/Synthetic2026_atlas_open')
  await page.getByTestId('open-palette').click()
  const input = page.getByTestId('palette-input')
  await input.fill('GENEP2 Y3')
  await expect(page.getByTestId('palette').getByRole('option').first()).toContainText('GENEP2 Y3 phospho · in run-open-1')
  await input.press('Enter')
  await expect.poll(() => hash(page)).toBe('#/model/run-open-1?entity=P10002-Y-3-phospho')
  await expect(page.getByTestId('entity-name')).toHaveText('GENEP2')
  await clean(page)
})

test.describe('Home', () => {
  test('Home holds the snapshot’s counts, its studies and how to cite it', async ({ page, go, browserName, context }) => {
    await go('/')
    const count = (key: string) => page.getByTestId('count').filter({ has: page.locator(`[data-count="${key}"]`) })
    await expect(count('studies')).toContainText(`${atlas.sections.export.studies} studies`)
    await expect(count('models')).toContainText(`${atlas.sections.runs.runs} models`)
    await expect(count('entities')).toContainText(`${atlas.sections.export.entities} entities`)
    await expect(count('entities')).toContainText('7 sites, 5 mRNA, 2 proteins')
    await expect(count('measured')).toContainText(`${atlas.sections.export.measurements} measured values`)
    await expect(page.getByTestId('also')).toContainText(`${atlas.sections.derived.curves} curves derived by ptmcurve`)
    // the similarity index's curves by kind; only the index is the atlas's
    const rows = (kind: string) => atlas.similarity!.pools.filter((p) => p.kind === kind).reduce((t, p) => t + p.rows, 0)
    await expect(page.getByTestId('also')).toContainText(`${rows('measured')} measured, ${rows('derived')} derived (ptmcurve) and ${rows('model')} model curves in the similarity index (computed by the atlas)`)
    // the studies, each with its licence, its models and a link to it
    const cards = page.getByTestId('study-card')
    await expect(cards).toHaveCount(2)
    await expect(cards.nth(0)).toContainText('Synthetic2026_atlas_open')
    await expect(cards.nth(0)).toContainText('CC-BY-4.0')
    await expect(cards.nth(0)).toContainText(`${runs.filter((r) => r.study_key === 'Synthetic2026_atlas_open').length} models`)
    await expect(cards.nth(0).getByRole('link', { name: 'Open study' })).toHaveAttribute('href', '#/study/Synthetic2026_atlas_open')
    await expect(cards.nth(1)).toContainText('no model')
    // cite this snapshot: from its CITATION.cff
    const cite = page.getByTestId('cite')
    const text = 'Mishra, A. (2026). ChronosPTM atlas, snapshot atlas-2026-01-01 (invented data) (Version atlas-2026-01-01) [Data set]. https://github.com/bibymaths/chronosptm'
    await expect(cite.getByTestId('citation')).toHaveText(text)
    await expect(cite.getByRole('link', { name: 'CITATION.cff' })).toHaveAttribute('href', './data/CITATION.cff')
    await expect(cite.getByRole('link', { name: 'doi:10.0000/invented-atlas-2' })).toHaveAttribute('href', 'https://doi.org/10.0000/invented-atlas-2')
    await expect(cite).toContainText('each study, run, network and figure keeps its own licence')
    if (browserName === 'chromium') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await cite.getByRole('button', { name: 'Copy citation' }).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text)
      await cite.getByRole('button', { name: 'Copy BibTeX' }).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('@misc{atlas-2026-01-01,')
    }
    // the footer: the snapshot, how to cite it, its data sources and the licences
    const foot = page.getByTestId('site-footer')
    await expect(foot).toContainText(`snapshot ${atlas.snapshot}`)
    await expect(foot.getByRole('link', { name: 'Third-party licences' })).toHaveAttribute('href', './THIRD_PARTY-LICENSES.txt')
    await expect(foot.getByRole('link', { name: 'CITATION.cff' })).toHaveAttribute('href', './data/CITATION.cff')
    // in the content's column
    const [f, c] = [await foot.boundingBox(), await page.locator('.home').boundingBox()]
    expect(Math.abs(f!.x - c!.x)).toBeLessThan(1)
    expect(Math.abs(f!.width - c!.width)).toBeLessThan(1)
    await foot.getByRole('button', { name: 'Cite this snapshot' }).click()
    await expect(page.locator('#cite')).toBeFocused()
    await clean(page)
  })

  test('left out, and why is in Data sources', async ({ page, go }, info) => {
    await go('/')
    // one drawer on the page, open or not
    await expect(page.getByTestId('data-sources')).toHaveCount(1)
    const open = page.getByTestId('data-sources-open')
    await open.click()
    const ds = page.getByRole('dialog', { name: 'Data sources' })
    await expect(ds).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    // (the many texts are read under the drawer's test id: under getByRole('dialog', { name }) Firefox's content
    // process crashes under the test runner)
    const drawer = page.getByTestId('data-sources')
    const left = drawer.getByTestId('left-out')
    await expect(left.getByRole('heading', { name: 'Left out, and why' })).toBeVisible()
    await expect(left).toContainText('Counts only: what was left out is not written to the snapshot, not even its name.')
    const rows = left.getByTestId('left-out-row')
    await expect(rows).toHaveCount(atlas.left_out.length)
    for (const [i, x] of atlas.left_out.entries()) {
      await expect(rows.nth(i)).toContainText(x.section)
      await expect(rows.nth(i)).toContainText(String(x.count))
      await expect(rows.nth(i)).toContainText(x.reason)
    }
    // every licence record atlas.json holds: the studies', the runs', the networks' and the ptmcurve gallery's
    const records = drawer.getByTestId('licence-record')
    await expect(records).toHaveCount(atlas.licences.length)
    for (const l of atlas.licences) await expect(records.filter({ hasText: `${l.scope} ${l.key}:` }), `${l.scope} ${l.key}`).toContainText(`licence ${l.license}`)
    // where the snapshot comes from
    await expect(drawer.getByTestId('source')).toHaveCount(Object.keys(atlas.sources).length)
    // this browser, visibly: cross-origin isolated or not
    await expect(drawer.getByTestId('coi')).toHaveText(info.project.metadata.mode === 'isolated' ? 'yes' : 'no')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(open).toBeFocused()
    // the footer opens the same drawer
    await page.getByTestId('site-footer').getByRole('button', { name: 'Data sources' }).click()
    await expect(ds).toBeVisible()
    await expect(page.getByTestId('data-sources')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await clean(page)
  })
})

// Firefox under the test runner crashes in axe's evaluate once an `expect` has run on the page (atlas.spec.ts), so the
// search and the drawer are opened with locator actions and waits only.
test.describe('accessibility of Home’s search and drawer (axe)', () => {
  for (const scheme of ['light', 'dark'] as const)
    for (const what of ['search results', 'data sources'] as const) {
      test(`${what} open (${scheme})`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto(`/${String(info.project.metadata.query ?? '')}#/`)
        await settledWithoutExpect(page)
        await page.locator(`html[data-theme=${scheme}]`).waitFor()
        if (what === 'search results') {
          await page.getByTestId('search').fill('GENEP')
          await page.getByTestId('hits-model').waitFor()
        } else {
          await page.getByTestId('data-sources-open').click()
          await page.locator('dialog[open] [data-testid=left-out]').waitFor()
        }
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
        expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
      })
    }
})
