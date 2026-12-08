import fs from 'node:fs';

/** Preinstalled Chromium (sandboxed CI/dev images). Falls back to Playwright's own browser when absent. */
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium';

export const chromiumLaunchOptions = {
  ...(fs.existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  args: ['--no-sandbox'],
};
