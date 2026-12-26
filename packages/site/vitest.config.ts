import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'happy-dom',
    setupFiles: ['./tests/setup-ui.ts'],
    include: ['tests/**/*.ui.test.{ts,tsx}'],
    passWithNoTests: true,
  },
});
