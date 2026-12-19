import { defineConfig, devices } from '@playwright/test';

// The app is built with a fake Supabase origin and served by `vite preview`, so the service worker is real.
// e2e/fixtures.ts routes every non-local request away from the network and fails any test that touches
// a *.supabase.co host, which keeps the suite off the production project.
export const E2E_SUPABASE_URL = 'https://e2e-mock.invalid';
const PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    serviceWorkers: 'allow',
  },
  projects: [
    { name: 'guest-360', use: { ...devices['Pixel 5'], viewport: { width: 360, height: 740 } }, testMatch: /guest|pwa/ },
    { name: 'hq-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }, testMatch: /hq|pwa/ },
  ],
  webServer: {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: `http://127.0.0.1:${PORT}/hq/login`,
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
    env: { VITE_SUPABASE_URL: E2E_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: 'e2e-publishable-key', VITE_VAULT_OPEN: 'true' },
  },
});
