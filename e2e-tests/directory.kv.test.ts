import { createExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import {
  test,
  beforeAll,
  expect,
  vi,
  afterEach,
  MockInstance,
  beforeEach,
} from 'vitest';
import { populateR2WithDevBucket } from './util';
import worker from '../src/worker';
import type { Env } from '../src/env';
import { CACHE_HEADERS } from '../src/constants/cache';
import { ReadDirectoryResult } from '../src/providers/provider';

const mockedEnv: Env = {
  ...env,
  ENVIRONMENT: 'e2e-tests',
  LOG_ERRORS: true,
  USE_KV: true,
};

vi.mock(
  import('../src/constants/latestVersions.json'),
  async importOriginal => {
    const original = await importOriginal();

    // Point all `latest-` directories to one that exists in the dev bucket
    Object.keys(original.default).forEach(branch => {
      let updatedValue: string;
      if (branch === 'node-latest.tar.gz') {
        updatedValue = 'latest/node-v20.0.0.tar.gz';
      } else {
        updatedValue = 'v20.0.0';
      }

      // @ts-expect-error
      original.default[branch] = updatedValue;
    });

    return original;
  }
);

let fetchSpy: MockInstance<typeof fetch>;

beforeAll(async () => {
  await populateR2WithDevBucket();
});

beforeEach(() => {
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Unexpected outbound request'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

// Ensure essential endpoints are routable
for (const path of ['/dist/', '/docs/', '/api/', '/download/', '/metrics/']) {
  test(`GET \`${path}\` returns 200`, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${path}`),
      mockedEnv,
      ctx
    );

    // Consume body promise
    await res.blob();

    expect(res.status).toBe(200);
  });

  const pathNoTrailingSlash = path.substring(0, path.length - 1);
  test(`GET \`${pathNoTrailingSlash}\` redirects to \`${path}\``, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${pathNoTrailingSlash}`),
      mockedEnv,
      ctx
    );

    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toStrictEqual(
      `https://localhost${path}`
    );
  });
}

test('GET `/dist/unknown-directory/` returns 404', async () => {
  const ctx = createExecutionContext();

  const res = await worker.fetch(
    new Request('https://localhost/dist/unknown-directory/'),
    mockedEnv,
    ctx
  );

  expect(res.status).toBe(404);
  expect(res.headers.get('cache-control')).toStrictEqual(CACHE_HEADERS.failure);
  expect(await res.text()).toStrictEqual('Directory not found');
});

test('Fetching asset in KV cache returns 200', async () => {
  const directoryName = crypto.randomUUID();

  const ctx = createExecutionContext();
  const url = `https://localhost/dist/${directoryName}/`;

  {
    const res = await worker.fetch(new Request(url), mockedEnv, ctx);

    // Consume body promise
    await res.blob();

    expect(res.status).toBe(404);
  }

  const cachedDirectoryListing: ReadDirectoryResult = {
    subdirectories: ['a', 'b'],
    files: [],
    hasIndexHtmlFile: false,
    lastModified: new Date(),
  };
  await env.DIRECTORY_CACHE.put(
    `nodejs/release/${directoryName}/`,
    JSON.stringify(cachedDirectoryListing)
  );

  {
    const res = await worker.fetch(new Request(url), mockedEnv, ctx);

    // Consume body promise
    await res.blob();

    expect(res.status).toBe(200);
  }
});

// Empty string makes it test `https://localhost/docs/...`
for (const prefix of ['', '/dist', '/download', '/download/release']) {
  test(`GET \`${prefix}/docs/latest-iron/\` returns 200`, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${prefix}/docs/latest-iron/`),
      mockedEnv,
      ctx
    );

    // Consume the body promise
    await res.blob();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toStrictEqual(
      CACHE_HEADERS.mutable
    );
  });

  test(`GET \`${prefix}/docs/latest-v20.x/\` returns 200`, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${prefix}/docs/latest-v20.x/`),
      mockedEnv,
      ctx
    );

    // Consume the body promise
    await res.blob();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toStrictEqual(
      CACHE_HEADERS.mutable
    );
  });

  test(`GET \`${prefix}/docs/\` returns 200`, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${prefix}/docs/v0.0.1/`),
      mockedEnv,
      ctx
    );

    // Consume the body promise
    await res.blob();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toStrictEqual(
      CACHE_HEADERS.mutable
    );
  });

  // Dir that actually exists in `nodejs/docs/`
  test(`GET \`${prefix}/docs/v0.0.1/\` returns 200`, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${prefix}/docs/v0.0.1/`),
      mockedEnv,
      ctx
    );

    // Consume the body promise
    await res.blob();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toStrictEqual(
      CACHE_HEADERS.mutable
    );
  });

  // Dir that's just a symlink `nodejs/docs/` -> `nodejs/release/v20.0.0/docs/`
  test(`GET \`${prefix}/docs/v20.0.0/\` returns 200`, async () => {
    const ctx = createExecutionContext();

    const res = await worker.fetch(
      new Request(`https://localhost${prefix}/docs/v20.0.0/`),
      mockedEnv,
      ctx
    );

    // Consume the body promise
    await res.blob();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toStrictEqual(
      CACHE_HEADERS.mutable
    );
  });
}
