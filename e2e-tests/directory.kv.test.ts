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
  S3_ENDPOINT: 'https://s3.mock',
  S3_ACCESS_KEY_ID: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  S3_ACCESS_KEY_SECRET:
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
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

const s3Url = new URL(mockedEnv.S3_ENDPOINT);
s3Url.host = `${mockedEnv.BUCKET_NAME}.${s3Url.host}`;

const S3_DIRECTORY_RESULT = `
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01">
  <Name>dist-prod</Name>
  <Prefix />
  <Marker />
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>false</IsTruncated>
  <CommonPrefixes>
    <Prefix>nodejs/release/v1.0.0/latest/</Prefix>
  </CommonPrefixes>
  <Contents>
    <ETag>"asd123"</ETag>
    <Key>nodejs/release/v1.0.0/index.json</Key>
    <LastModified>2023-09-12T05:43:00.000Z</LastModified>
    <Size>18</Size>
  </Contents>
</ListBucketResult>`;

const S3_EMPTY_DIRECTORY_RESULT = `
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01">
  <Name>dist-prod</Name>
  <Prefix />
  <Marker />
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>false</IsTruncated>
</ListBucketResult>`;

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

function mockS3Response(body: string, prefix?: string): void {
  fetchSpy.mockImplementationOnce(async (input, init) => {
    const url = new URL(new Request(input, init).url);

    if (
      url.origin !== s3Url.origin ||
      (prefix !== undefined && url.searchParams.get('prefix') !== prefix)
    ) {
      throw new Error(`Unexpected request to ${url}`);
    }

    return new Response(body);
  });
}

// Ensure essential endpoints are routable
for (const path of ['/dist/', '/docs/', '/api/', '/download/', '/metrics/']) {
  test(`GET \`${path}\` returns 200`, async () => {
    mockS3Response(S3_DIRECTORY_RESULT);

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
}

test('GET `/dist/unknown-directory/` returns 404', async () => {
  mockS3Response(
    S3_EMPTY_DIRECTORY_RESULT,
    'nodejs/release/unknown-directory/'
  );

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
  mockS3Response(S3_EMPTY_DIRECTORY_RESULT, `nodejs/release/${directoryName}/`);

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

test('GET `/dist` redirects to `/dist/`', async () => {
  mockS3Response(S3_DIRECTORY_RESULT, 'nodejs/release/');

  const ctx = createExecutionContext();

  const res = await worker.fetch(
    new Request('https://localhost/dist'),
    mockedEnv,
    ctx
  );

  expect(res.status).toBe(301);
  expect(res.headers.get('location')).toStrictEqual('https://localhost/dist/');
});

for (const prefix of ['/dist', '/download/release']) {
  test(`GET \`${prefix}/docs/\` returns 200`, async () => {
    mockS3Response(S3_DIRECTORY_RESULT);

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
    mockS3Response(S3_DIRECTORY_RESULT, 'nodejs/docs/v0.0.1/');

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
    mockS3Response(S3_DIRECTORY_RESULT, 'nodejs/release/v20.0.0/docs/');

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
