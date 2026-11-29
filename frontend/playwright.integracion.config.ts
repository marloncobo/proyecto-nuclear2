import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testDir: './pruebas-integracion',
  outputDir: './test-results/integracion',
  workers: 1,
  timeout: 60_000,
  use: {
    ...base.use,
    timezoneId: 'America/Bogota',
    viewport: { width: 1440, height: 1000 },
  },
});
