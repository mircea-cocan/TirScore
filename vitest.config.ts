import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    // Les tests attaquent les sources TypeScript : pas besoin de builder les paquets avant de
    // tester.
    alias: {
      '@tirscore/shared': src('./packages/shared/src/index.ts'),
      '@tirscore/noyau': src('./packages/noyau/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.{test,spec}.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'packages/shared/src/**/*.ts',
        'packages/noyau/src/**/*.ts',
        'packages/server/src/**/*.ts',
      ],
      exclude: ['**/*.{test,spec}.ts', '**/index.ts'],
    },
  },
});
