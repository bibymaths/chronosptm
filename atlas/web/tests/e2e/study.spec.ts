// The Study page over the demo snapshot (invented data): its models, each with "Explore the model" when runs.json gives
// it an engine (else "stored curves only", in words, and no button), with its distance to measured (null is "not
// stated", never 0); the entities it measured (measured values only); its files; and its Data sources drawer with the
// study's provenance, the files the page's values come from with their sha256, and the ChronosForge record linked to
// it (or the words that none is).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { parquetReadObjects } from 'hyparquet'
import { decompress } from 'fzstd'
import { DISTANCE_WORDS } from '../../src/lib/data/words'
import { test, expect, settled, settledWithoutExpect, clean } from './fixtures'

const STUDY = 'Synthetic2026_atlas_open'
const SECOND = 'Synthetic2026_atlas_second'
const ROUTE = `/study/${STUDY}`
const json = (path: string) => JSON.parse(readFileSync(`dist/data/${path}`, 'utf8'))
const atlas = json('atlas.json') as { files: { path: string; sha256: string; bytes: number; kind: string }[]; licences: { scope: string; key: string; license: string | null }[] }
const runs = (json('runs/runs.json') as { runs: { run_id: string; study_key: string; engine?: string | null; entities?: string[] }[] }).runs
const distances = json('runs/distances.json') as { runs: { run_id: string; total: { rss: number | null; n: number } }[] }
const releases = (json('forge/releases.json') as { releases: Record<string, any>[] }).releases
const ours = runs.filter((r) => r.study_key === STUDY)
const sha = (path: string) => atlas.files.find((f) => f.path === path)!.sha256
const licenceOf = (scope: string, key: string) => atlas.licences.find((l) => l.scope === scope && l.key === key)!.license
/** words.ts fmtDistance (3 significant digits) */
const fmt = (rss: number) => (rss !== 0 && Math.abs(rss) < 1e-3 ? rss.toExponential(2) : String(+rss.toPrecision(3)))
/** --atlas-accent as this page computes it */
const accentOf = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.color = 'var(--atlas-accent)'
    const colour = getComputedStyle(probe).color
    probe.remove()
    return colour
  })
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash)

/** A parquet file of the snapshot as rows (zstd, as the export writes it). */
async function parquet(path: string): Promise<Record<string, unknown>[]> {
  const b = readFileSync(`dist/data/${path}`)
  const file = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  return (await parquetReadObjects({ file, compressors: { ZSTD: (input: Uint8Array) => decompress(input) } })) as Record<string, unknown>[]
}

/** Some of the snapshot's JSON files changed (atlas.json then lists their new sha256, as a snapshot sealed that way
 *  would); the service worker is blocked where this is used, so every file comes from the routes. */
async function patchJson(page: Page, changes: Record<string, (v: any) => void>) {
  const bodies = new Map<string, Buffer>()
  for (const [path, change] of Object.entries(changes)) {
    const v = json(path)
    change(v)
    bodies.set(path, Buffer.from(JSON.stringify(v)))
  }
  await page.route('**/data/atlas.json', async (route) => {
    const res = await route.fetch()
    const a = await res.json()
    for (const [path, body] of bodies) Object.assign(a.files.find((f: { path: string }) => f.path === path), { sha256: createHash('sha256').update(body).digest('hex'), bytes: body.byteLength })
    await route.fulfill({ response: res, body: JSON.stringify(a) })
  })
  for (const [path, body] of bodies) await page.route(`**/data/${path}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }))
}

test.describe('the models of a study', () => {
  test('each model has Explore the model and opens #/model/<id>', async ({ page, go }) => {
    await go(ROUTE)
    expect(ours.length).toBe(2)
    const models = page.getByTestId('models')
    await expect(models.locator('h2')).toHaveText(`Models · ${ours.length} fitted to this study`)
    // the distance is the atlas's own, named in words
    await expect(models).toContainText(DISTANCE_WORDS)
    await expect(models).toContainText('computed by the atlas')
    const cards = page.getByTestId('model')
    await expect(cards).toHaveCount(ours.length)
    for (const [i, r] of ours.entries()) {
      const card = cards.nth(i)
      await expect(card.locator('h3')).toHaveText(r.run_id)
      const d = distances.runs.find((x) => x.run_id === r.run_id)!
      await expect(card.getByTestId('model-distance')).toHaveText(`distance to measured: ${fmt(d.total.rss!)} (${d.total.n} points)`)
      // counted by entity id (the table above counts an id measured as protein and as mRNA twice): the unit is named
      await expect(card).toContainText(`fits ${r.entities!.length} measured entity ids`)
      // the primary button: a link to the model's Explorer, filled with the accent (Slate)
      const explore = card.getByTestId('explore')
      await expect(explore).toHaveText(/^Explore the model/)
      await expect(explore).toHaveAttribute('href', `#/model/${r.run_id}`)
      await expect(explore).toHaveCSS('background-color', await accentOf(page))
      await expect(card.getByTestId('stored-only')).toHaveCount(0)
    }
    await cards.nth(1).getByTestId('explore').click()
    await expect.poll(() => hash(page)).toBe(`#/model/${ours[1].run_id}`)
    await settled(page)
    await expect(page.locator('main h1')).toHaveText(ours[1].run_id)
    await clean(page)
    // a study no model is fitted to says so, and offers no Explore
    await go(`/study/${SECOND}`)
    await expect(page.getByTestId('model')).toHaveCount(0)
    await expect(page.getByTestId('models')).toContainText('No public model is fitted to this study.')
    await expect(page.getByTestId('explore')).toHaveCount(0)
    await clean(page)
  })
})

test.describe('a model the atlas cannot run, a model without a distance', () => {
  test.use({ serviceWorkers: 'block' })
  test('stored curves only, in words and with no Explore button; no distance is said so and why, never 0', async ({ page, go }) => {
    await patchJson(page, {
      'runs/runs.json': (d) => delete d.runs.find((r: { run_id: string }) => r.run_id === ours[1].run_id).engine,
      'runs/distances.json': (d) => (d.runs.find((r: { run_id: string }) => r.run_id === ours[0].run_id).total = { rss: null, n: 0 }),
    })
    await go(ROUTE)
    const cards = page.getByTestId('model')
    await expect(cards).toHaveCount(2)
    await expect(cards.nth(0).getByTestId('model-distance')).toHaveText('distance to measured: none (nothing was compared)')
    await expect(cards.nth(0).getByTestId('explore')).toHaveAttribute('href', `#/model/${ours[0].run_id}`)
    await expect(cards.nth(1).getByTestId('explore')).toHaveCount(0)
    await expect(cards.nth(1).getByTestId('stored-only')).toContainText('stored curves only')
    await expect(cards.nth(1).getByRole('link', { name: 'Its stored curves' })).toHaveAttribute('href', `#/model/${ours[1].run_id}`)
    await expect(cards.nth(1).getByTestId('model-distance')).toHaveText(/^distance to measured: \d/)
    await clean(page)
  })
  test('a model whose parity failed: its stored curves with the reason, and the same Explorer', async ({ page, go }) => {
    await patchJson(page, {
      [`runs/${ours[1].run_id}/engine/parity.json`]: (p) => Object.assign(p, { reproduces: false, reason: '3 of 69 stored points differ beyond the tolerance (invented for this test).' }),
    })
    await go(ROUTE)
    const cards = page.getByTestId('model')
    await expect(cards.nth(0).getByTestId('explore')).toHaveAttribute('href', `#/model/${ours[0].run_id}`)
    await expect(cards.nth(1).getByTestId('explore')).toHaveCount(0)
    await expect(cards.nth(1).getByTestId('stored-only')).toHaveText(
      'stored curves only: the atlas’s compiled model did not reproduce the run’s stored trajectories (engine/parity.json): 3 of 69 stored points differ beyond the tolerance (invented for this test). Its stored curves',
    )
    await cards.nth(1).getByRole('link', { name: 'Its stored curves' }).click()
    await expect.poll(() => hash(page)).toBe(`#/model/${ours[1].run_id}`)
    await settled(page)
    await expect(page.locator('main h1')).toHaveText(ours[1].run_id)
    await clean(page)
  })
})

test('the entities measured: the study’s measured entities only, each with its values and how many are missing', async ({ page, go }) => {
  const meas = (await parquet('export/measurements.parquet')).filter((m) => m.study_key === STUDY)
  const want = new Map<string, { id: string; kind: string; values: number; missing: number }>()
  for (const m of meas) {
    const k = `${m.entity_id} ${m.entity_kind}`
    const w = want.get(k) ?? { id: String(m.entity_id), kind: String(m.entity_kind), values: 0, missing: 0 }
    w.values += 1
    if (m.value === null) w.missing += 1
    want.set(k, w)
  }
  expect(want.size).toBeGreaterThan(10)
  await go(ROUTE)
  const box = page.getByTestId('entities')
  await expect(box.locator('h2')).toHaveText(`Entities measured · ${want.size}`)
  await expect(box).toContainText('measured values only')
  const rows = box.getByTestId('entity-row')
  await expect(rows).toHaveCount(10)
  await box.getByTestId('show-all').click()
  await expect(rows).toHaveCount(want.size)
  await expect(box.getByTestId('show-all')).toHaveCount(0)
  for (const w of want.values()) {
    const row = box.locator(`[data-testid=entity-row][data-entity="${w.id}"][data-kind="${w.kind}"]`)
    await expect(row.locator('td.n').nth(0), `${w.id} ${w.kind}`).toHaveText(String(w.values))
    await expect(row.locator('td.n').nth(1), `${w.id} ${w.kind}`).toHaveText(String(w.missing))
  }
  // an entity a model of the study fits opens that model's Explorer at it (the two models are as close: the first);
  // one no model fits is not a link, and says so
  const site = box.locator('[data-testid=entity-row][data-entity="P10001-S-5-phospho"]')
  await expect(site.locator('a')).toHaveAttribute('href', `#/model/${ours[0].run_id}?entity=P10001-S-5-phospho`)
  await expect(site.locator('a')).toHaveText('GENEP1 S5 phospho')
  const none = box.locator('[data-testid=entity-row][data-entity="Z9ZZG1"]')
  await expect(none.locator('a')).toHaveCount(0)
  await expect(none).toContainText('no model of this study fits it')
  await clean(page)
})

test('the files: the study’s tables and each model’s files, each with its sha256 and a download', async ({ page, go }) => {
  await go(ROUTE)
  const files = page.locator('[role=region][aria-label="Files of this study"]')
  const want = [
    ...atlas.files.filter((f) => f.path.startsWith('export/')),
    // the tables its ptmcurve source, its ChronosForge record and its models are in (they hold every study's)
    ...['derived/curves.parquet', 'derived/observations.parquet', 'derived/sources.json', `derived/figures/${STUDY}-ptmcurve.html`, 'forge/releases.json', 'runs/runs.json', 'runs/trajectories.parquet', 'runs/distances.json'].map((p) => atlas.files.find((f) => f.path === p)!),
    ...ours.flatMap((r) => atlas.files.filter((f) => f.path.startsWith(`runs/${r.run_id}/`))),
  ]
  await expect(files.locator('[data-testid=file-row]')).toHaveCount(new Set(want.map((f) => f.path)).size)
  for (const f of want) {
    const row = files.locator(`[data-testid=file-row][data-path="${f.path}"]`)
    await expect(row.locator('.fsha'), f.path).toHaveText(f.sha256)
    await expect(row.locator('a'), f.path).toHaveAttribute('href', `./data/${f.path}`)
    await expect(row.locator('a'), f.path).toHaveAttribute('download', f.path.split('/').pop()!)
  }
  // each model's files are under its own heading, also in its Model card
  for (const r of ours) await expect(files.getByTestId(`model-files-${r.run_id}`)).toContainText(`Files of ${r.run_id}`)
  // another study's figure is not this study's
  await expect(files.locator('[data-path="derived/figures/INVENTED1.html"]')).toHaveCount(0)
})

test.describe('the Data sources of a study', () => {
  test('provenance and the ChronosForge record are in Data sources', async ({ page, go }) => {
    await go(ROUTE)
    // one drawer on the page, open or not
    await expect(page.getByTestId('data-sources')).toHaveCount(1)
    const open = page.getByTestId('data-sources-open')
    await open.click()
    const ds = page.getByRole('dialog', { name: 'Data sources' })
    await expect(ds).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    // (read under the drawer's test id: a many-element read under getByRole('dialog', { name }) crashes Firefox's
    // content process under the test runner)
    const drawer = page.getByTestId('data-sources')
    await expect(drawer).toContainText(`study ${STUDY}`)
    // the licence records of what the page shows: the study's and its models'; no network's (it shows none)
    const records = drawer.getByTestId('licence-record')
    await expect(records).toHaveCount(1 + ours.length)
    await expect(records.filter({ hasText: `study ${STUDY}:` })).toContainText(`licence ${licenceOf('study', STUDY)}`)
    for (const r of ours) await expect(records.filter({ hasText: `run ${r.run_id}:` })).toContainText(`licence ${licenceOf('run', r.run_id)}`)
    // the study's provenance, as studies.parquet states it (null is "not stated")
    const prov = drawer.getByTestId('provenance')
    await expect(prov.locator('h3')).toHaveText(`Provenance of ${STUDY}`)
    await expect(prov.getByTestId('prov-api')).toHaveText('1.3')
    await expect(prov.getByTestId('prov-origin')).toHaveText('not stated')
    await expect(prov).toContainText(`${STUDY}-ptmcurve`)
    // every value of the page traces to a file, with its sha256
    const from = prov.getByTestId('value-file')
    for (const path of ['export/studies.parquet', 'export/conditions.parquet', 'export/measurements.parquet', 'export/entities.parquet', 'runs/runs.json', 'runs/distances.json', 'forge/releases.json', 'derived/sources.json'])
      await expect(from.filter({ hasText: path }), path).toContainText(sha(path))
    // the ChronosForge record the gather configuration links to this study; its licence is the study's
    const rel = releases.find((r) => r.study_key === STUDY)!
    const forge = drawer.getByTestId('forge')
    await expect(forge.getByTestId('forge-release')).toHaveCount(releases.filter((r) => r.study_key === STUDY).length)
    const one = forge.getByTestId('forge-release').first()
    await expect(one.locator('h4')).toHaveText(`release ${rel.key}`)
    await expect(one.getByTestId('forge-licence')).toContainText(`Its licence is the study’s: ${licenceOf('study', STUDY)}`)
    for (const s of [rel.status, rel.pipeline_version, rel.git_commit, rel.study.accessions.pride, rel.record_sha256['provenance.yaml'], rel.record_sha256['run_manifest.json'], rel.files[0].path, rel.files[0].sha256, rel.steps[0].commands[0], rel.note])
      await expect(one, String(s)).toContainText(String(s))
    // the files this visit read, each with its sha256
    await expect(drawer.getByTestId('read-row').filter({ hasText: 'forge/releases.json' })).toContainText(sha('forge/releases.json'))
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(open).toBeFocused()
    await clean(page)
    // a study no release is linked to says so, and shows none
    await go(`/study/${SECOND}`)
    await page.getByTestId('data-sources-open').click()
    const other = page.getByTestId('data-sources').getByTestId('forge')
    await expect(other.getByTestId('forge-none')).toHaveText('no ChronosForge release is linked to this study')
    await expect(other.getByTestId('forge-release')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await clean(page)
  })
})

// Firefox under the test runner crashes in axe's evaluate once an `expect` has run on the page (atlas.spec.ts), so the
// drawer is opened with locator actions and waits only.
test.describe('accessibility of the Study’s drawer (axe)', () => {
  for (const scheme of ['light', 'dark'] as const)
    test(`data sources open (${scheme})`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`/${String(info.project.metadata.query ?? '')}#${ROUTE}`)
      await settledWithoutExpect(page)
      await page.locator(`html[data-theme=${scheme}]`).waitFor()
      await page.getByTestId('data-sources-open').click()
      await page.locator('dialog[open] [data-testid=forge]').waitFor()
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
    })
})
