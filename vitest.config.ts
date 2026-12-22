import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['runs/**', 'work/**', 'work-test/**', 'node_modules/**']
  }
});
