// The screenshots of the atlas's pages (plan task I1), written where SCREENS names (scratchpad), never asserted: Home,
// Study and the Explorer in Slate and Midnight, Cascade and SBGN, the band closed and open, top k, Zen Orbit and Flow.
// Runs only when SCREENS is set.
import { test, settled } from './fixtures'

const DIR = process.env.SCREENS
const x = (...items: unknown[]) => encodeURIComponent(JSON.stringify(items))
const MODEL = '/model/run-open-1'
const KO = `x=${x(['knockout', 'K10001'])}`

test.describe('screenshots', () => {
  test.skip(!DIR, 'SCREENS is not set')
  test.use({ viewport: { width: 1440, height: 900 } })
  for (const scheme of ['light', 'dark'] as const) {
    const name = scheme === 'light' ? 'slate' : 'midnight'
    test(`pages in ${name}`, async ({ page, go }) => {
      await page.emulateMedia({ colorScheme: scheme })
      const shot = async (file: string, route: string, wait?: () => Promise<unknown>) => {
        await go(route)
        await settled(page)
        if (wait) await wait()
        await page.waitForTimeout(1200)
        await page.screenshot({ path: `${DIR}/${name}-${file}.png` })
      }
      await shot('01-home', '/')
      await shot('02-study', '/study/Synthetic2026_atlas_open')
      await shot('03-explorer-cascade-band-closed', MODEL)
      await shot('04-explorer-cascade-band-open', `${MODEL}?net=open&${KO}`)
      await shot('05-explorer-sbgn-band-open', `${MODEL}?net=open&style=sbgn&${KO}`)
      await shot('06-explorer-top-k', `${MODEL}?sim=5&entity=P10001-S-5-phospho`)
      await shot('07-explorer-change-points', `${MODEL}?cp=1&${KO}`)
      await shot('08-explorer-dose-response', `${MODEL}?x=${x(['dose', ['inhibit', 'K10001', 1]])}`)
      for (const [file, q] of [['09-zen-orbit', `zen=1&${KO}`], ['10-zen-flow', `zen=flow&${KO}`]]) {
        await go(`${MODEL}?${q}`)
        await page.waitForSelector('[data-laid=true]')
        const play = page.locator('.lg-time .play')
        if ((await play.getAttribute('aria-label')) === 'Pause') await play.click()
        await page.locator('.lg-track input').fill('0')
        await page.waitForTimeout(2500)
        await page.screenshot({ path: `${DIR}/${name}-${file}.png` })
      }
      await page.getByRole('searchbox', { name: 'Find a node' }).fill('P10001 S_5')
      await page.waitForTimeout(1200)
      await page.screenshot({ path: `${DIR}/${name}-11-zen-flow-node-card.png` })
    })
  }
})
