import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 65_000,
  expect: { timeout: 8_000 },
  workers: 1,
  reporter: 'list',
})
