import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: {
        configPath: './wrangler.jsonc',
      },
      miniflare: {
        r2Buckets: ['R2_BUCKET'],
        kvNamespaces: ['DIRECTORY_CACHE'],
      },
    }),
  ],
  resolve: {
    // Matches the alias in wrangler.jsonc, which the test pool doesn't read
    alias: [
      {
        find: /^@aws-sdk\/xml-builder$/,
        replacement: '@aws-sdk/xml-builder/dist-cjs/index.js',
      },
    ],
  },
  test: {
    globalSetup: ['./vitest-setup.ts'],
  },
});
