import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', testMatch: '**/*.e2e.ts', fullyParallel: true, workers: 3, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:1420', channel: 'chrome', reducedMotion: 'reduce', screenshot: 'only-on-failure' },
  webServer: { command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 1420 --strictPort', url: 'http://127.0.0.1:1420', reuseExistingServer: true }
});