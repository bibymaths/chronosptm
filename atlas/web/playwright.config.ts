// End-to-end tests of the built site (dist/, `npm run build`) over the demo snapshot (invented data only).
// Every browser runs twice: "isolated" (the server sends COOP/COEP, so the page is cross-origin isolated from the
// first load) and "plain" (not isolated: no such headers, and ?coi=0 keeps the service worker from adding them).
// WebKit needs its system libraries (`npx playwright install --with-deps webkit`, as CI does); where they are missing,
// PW_WEBKIT_EXECUTABLE may name a launcher script that provides them.
import { defineConfig, devices } from '@playwright/test'

const ISOLATED = Number(process.env.ATLAS_E2E_PORT ?? 4310)
const PLAIN = ISOLATED + 1
const webkitExe = process.env.PW_WEBKIT_EXECUTABLE

const browsers = [
  ['chromium', devices['Desktop Chrome']],
  ['firefox', devices['Desktop Firefox']],
  ['webkit', devices['Desktop Safari']],
] as const
const modes = [
  { mode: 'isolated', port: ISOLATED, query: '' },
  { mode: 'plain', port: PLAIN, query: '?coi=0' },
] as const

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: { viewport: { width: 1360, height: 900 }, acceptDownloads: true, trace: 'retain-on-failure' },
  projects: browsers.flatMap(([name, device]) =>
    modes.map(({ mode, port, query }) => ({
      name: `${name}-${mode}`,
      metadata: { mode, query },
      // Firefox 159's content process now and then exits on SIGSEGV while axe walks a page ("process N exited on
      // signal 11", the test then fails with "Page crashed"); also with its sandbox disabled. One retry, in a new
      // context; Playwright reports such a test as flaky, never as passed.
      ...(name === 'firefox' ? { retries: 1 } : {}),
      use: {
        ...device,
        viewport: { width: 1360, height: 900 },
        baseURL: `http://127.0.0.1:${port}`,
        ...(name === 'webkit' && webkitExe ? { launchOptions: { executablePath: webkitExe } } : {}),
      },
    })),
  ),
  webServer: [
    { command: `node scripts/serve.mjs --dir dist --port ${ISOLATED} --isolate --quiet`, url: `http://127.0.0.1:${ISOLATED}/`, reuseExistingServer: false, timeout: 20_000 },
    { command: `node scripts/serve.mjs --dir dist --port ${PLAIN} --quiet`, url: `http://127.0.0.1:${PLAIN}/`, reuseExistingServer: false, timeout: 20_000 },
  ],
})
