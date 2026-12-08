import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig({ mode: 'test', command: 'serve' }),
  defineConfig({
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./tests/setup.ts'],
      // Playwright specs (e2e/**/*.spec.ts) are run by `npx playwright test`, never by Vitest.
      exclude: [...configDefaults.exclude, 'e2e/**', 'test-results/**', 'playwright-report/**'],
    },
  })
);
