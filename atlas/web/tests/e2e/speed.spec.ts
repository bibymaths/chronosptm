// Speed (G5) in a real page: the Explorer's Parquet files are decoded in the Parquet worker, and no script the page
// itself runs holds the decoder (hyparquet). The demo snapshot (invented data).
import { test, expect } from './fixtures'

/** A string only hyparquet's code holds (its footer check), so a script that has it carries the decoder. */
const DECODER = 'parquet file invalid (footer != PAR1)'

test('the explorer’s parquet decodes off the main thread', async ({ page, go }) => {
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  await go('/model/run-open-1')
  await expect(page.getByTestId('engine-status')).toHaveText(/simulated by the atlas/)
  // the cards draw from Parquet: the measured points (export/measurements.parquet) and the run's trajectories
  const legend = page.getByTestId('card').first().getByTestId('legend')
  await expect(legend).toContainText('measured')
  const parquet = workers.filter((u) => /\/assets\/parquet\.worker-[^/]+\.js$/.test(u))
  expect(parquet, `workers: ${workers.join(', ')}`).toHaveLength(1)
  // every script the page loaded (its entry, the chunks it imported, the Explorer's): none decodes Parquet
  const scripts = await page.evaluate(() => [...new Set([...[...document.querySelectorAll('script[src], link[rel=modulepreload]')].map((e) => (e as HTMLScriptElement).src || (e as HTMLLinkElement).href), ...performance.getEntriesByType('resource').map((e) => e.name)])].filter((u) => /\.m?js(\?|$)/.test(u)))
  const own = scripts.filter((u) => !workers.includes(u))
  expect(own.some((u) => /\/assets\/Model-[^/]+\.js$/.test(u)), `the Explorer's chunk is among ${own.join(', ')}`).toBe(true)
  for (const u of own) expect((await (await page.request.get(u)).text()).includes(DECODER), `${u} holds the Parquet decoder`).toBe(false)
  // and the worker's script does
  expect((await (await page.request.get(parquet[0])).text()).includes(DECODER)).toBe(true)
})
