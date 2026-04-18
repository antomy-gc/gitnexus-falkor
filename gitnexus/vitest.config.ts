import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: 'forks',
    globals: true,
    teardownTimeout: 3000,

    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/cli/index.ts', 'src/server/**', 'src/core/wiki/**'],
      thresholds: {
        statements: 20,
        branches: 18,
        functions: 22,
        lines: 20,
      },
    },

    projects: [
      {
        extends: true,
        test: {
          name: 'falkor-db',
          include: ['test/integration/falkor-adapter.test.ts'],
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: 'default',
          sequence: { groupOrder: 2 },
          include: ['test/**/*.test.ts'],
          exclude: ['test/integration/falkor-adapter.test.ts'],
        },
      },
    ],
  },
});
