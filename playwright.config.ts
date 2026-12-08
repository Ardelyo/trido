import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromiumLaunchOptions } from './e2e/browser';

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;

/** Isolated rooms file so e2e never touches (or inherits) a developer's rooms_persistence.json. */
const roomsFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trido-e2e-')), 'rooms.json');

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }]]
    : [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: chromiumLaunchOptions,
      },
    },
  ],
  webServer: {
    // server.ts serves the Vite dev middleware + Socket.IO + /api from a single port.
    command: 'npx tsx server.ts',
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'development',
      SERVER_PORT: String(PORT),
      PORT: String(PORT),
      ROOMS_FILE_PATH: roomsFile,
    },
  },
});
