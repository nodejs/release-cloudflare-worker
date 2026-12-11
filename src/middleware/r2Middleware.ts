import * as Sentry from '@sentry/cloudflare';
import { CACHE_HEADERS } from '../constants/cache';
import docsDirectory from '../constants/docsDirectory.json' assert { type: 'json' };
import type { Context } from '../context';
import type {
  GetFileResult,
  HeadFileResult,
  Provider,
} from '../providers/provider';
import { R2Provider } from '../providers/r2Provider';
import responses from '../responses';
import { hasTrailingSlash, isDirectoryPath } from '../utils/path';
import { cacheControlFor } from '../utils/cache';
import type { Middleware } from './middleware';
import latestVersions from '../constants/latestVersions.json' assert { type: 'json' };
import type { Request } from '../routes/request';
import { renderDirectoryListing } from '../utils/directoryListing';
import { env } from 'cloudflare:workers';
import { getOriginalUrl, parseConditionalHeaders } from '../utils/request';
import { once } from '../utils/memo';
import internalServerError from '../responses/internalServerError';
import { KvProvider } from '../providers/kvProvider';
import { Router } from '../routes';

const getR2Provider = once((ctx: Context) => new R2Provider({ ctx }));
const getKvProvider = once(
  (ctx: Context, r2Provider: R2Provider) => new KvProvider(ctx, r2Provider)
);

export class R2Middleware implements Middleware {
  #subrouter = buildR2Subrouter();

  async handle(request: Request, ctx: Context): Promise<Response> {
    const response = await this.#subrouter.fetch(request, ctx);

    return response;
  }
}

/**
 * Wrap an R2 call with common error handling
 * @param fn
 * @returns <T> if fn didn't throw, a {@link Reponse} otherwise
 * @throws anything that's thrown by fn and isn't an error
 */
async function wrapR2Call<T>(fn: () => Promise<T>): Promise<T | Response> {
  try {
    const result = await fn();

    return result;
  } catch (err) {
    if (err instanceof Error) {
      // Error object likely from R2, let's handle it here

      // See https://developers.cloudflare.com/r2/api/error-codes/#error-code-reference
      if (err.message.includes('10020')) {
        // R2 error: object name not valid, url probably has some weirdness in it
        return responses.badRequest();
      } else if (err.message.includes('10039')) {
        // R2 error: range not compatible, probably out of bounds
        return new Response(undefined, {
          status: 416,
          headers: { 'cache-control': CACHE_HEADERS.failure },
        });
      }

      // We need to report it ourselves since we're not throwing it to the
      // router
      Sentry.captureException(err);

      return internalServerError(err, env);
    }

    // Not an error, throw just for visibility
    throw err;
  }
}

/*
 * Temp helper function for deciding if we wanna use the KV directory cache or
 * just R2
 */
function determineDirectoryProvider(path: string, ctx: Context): Provider {
  const r2Provider = getR2Provider(ctx);

  if (ctx.env.USE_KV) {
    if (ctx.env.KV_DIRECTORIES === undefined) {
      // Using kv for all directories
      return getKvProvider(ctx, r2Provider);
    }

    for (const prefix of ctx.env.KV_DIRECTORIES) {
      if (path.startsWith(prefix)) {
        // A path we wanna use kv for
        return getKvProvider(ctx, r2Provider);
      }
    }

    // If we're here then it's not a directory we wanna use kv for
  }

  return r2Provider;
}

async function handleDirectory(
  request: Request,
  r2Path: string,
  ctx: Context
): Promise<Response> {
  if (!hasTrailingSlash(request.urlObj.pathname)) {
    // We always want directory listing requests to have a trailing slash
    const url = getOriginalUrl(request);
    return Response.redirect(`${url}/`, 301);
  }

  const result = await determineDirectoryProvider(r2Path, ctx).readDirectory(
    r2Path
  );

  if (result === undefined) {
    return responses.directoryNotFound(request.method);
  }

  if (result.hasIndexHtmlFile) {
    // Prioritize showing index files over directory listings
    return handleFile(request, r2Path + 'index.html', ctx);
  }

  let responseBody;
  if (request.method === 'GET') {
    responseBody = renderDirectoryListing(getOriginalUrl(request), result);
  }

  return new Response(responseBody, {
    headers: {
      'last-modified': result.lastModified.toUTCString(),
      'content-type': 'text/html',
      // Directory listings change as files are added.
      'cache-control': CACHE_HEADERS.mutable,
      'cache-tag': 'release-worker,release-worker:directory',
    },
  });
}

/**
 * Provider headers plus the `cache-control` only we can decide, since it
 *  depends on the original (unsubstituted) request URL.
 */
function responseHeaders(
  result: GetFileResult | HeadFileResult,
  request: Request
): Record<string, string> {
  return {
    ...result.httpHeaders,
    'cache-control': cacheControlFor(
      getOriginalUrl(request).pathname,
      result.httpStatusCode
    ),
  };
}

function handleFile(
  request: Request,
  r2Path: string,
  ctx: Context
): Promise<Response> {
  switch (request.method) {
    case 'HEAD':
      return headFile(request, r2Path, ctx);
    case 'GET':
      return getFile(request, r2Path, ctx);
  }

  throw new Error('R2Middleware handleFile unsupported method');
}

async function headFile(
  request: Request,
  r2Path: string,
  ctx: Context
): Promise<Response> {
  const result = await wrapR2Call(() => getR2Provider(ctx).headFile(r2Path));

  if (result instanceof Response) {
    return result;
  }

  if (result === undefined) {
    return responses.fileNotFound(request.method);
  }

  return new Response(undefined, {
    status: result.httpStatusCode,
    headers: responseHeaders(result, request),
  });
}

async function getFile(
  request: Request,
  r2Path: string,
  ctx: Context
): Promise<Response> {
  const provider = getR2Provider(ctx);

  const result = await wrapR2Call(() =>
    provider.getFile(r2Path, {
      conditionalHeaders: parseConditionalHeaders(request.headers),
    })
  );

  if (result instanceof Response) {
    return result;
  }

  if (result === undefined) {
    return responses.fileNotFound(request.method);
  }

  return new Response(result.contents, {
    status: result.httpStatusCode,
    headers: responseHeaders(result, request),
  });
}

function buildR2SubrouterMiddleware(
  pathResolver: (request: Request) => string
): Middleware {
  return {
    async handle(request, ctx): Promise<Response> {
      const path = pathResolver(request);
      const isPathADirectory = isDirectoryPath(path);

      Sentry.addBreadcrumb({
        category: 'R2Middleware',
        data: {
          r2Path: path,
          isPathADirectory,
        },
      });

      return isPathADirectory
        ? handleDirectory(request, path, ctx)
        : handleFile(request, path, ctx);
    },
  };
}

/**
 * todo this can just be separate top level middlewares instead of a subrouter
 *
 * Primarily due to symlinks, mapping a URL pathname to the R2 bucket path is a
 * bit messy. This subrouter is meant to simplify (or at least dedupe) the code
 * needed to do this mapping correctly.
 */
function buildR2Subrouter(): Router {
  const router = new Router();

  // Few assumptions we can safely make here:
  // 1. Paths will have a prefixed `/`
  // 2. Directories will have a trailing `/`, files will not
  // 3. Any request's method here is one we should be handling

  const mainlineReleaseDocsDirectoryMiddleware = buildR2SubrouterMiddleware(
    ({ params }) => {
      if (!params.version) {
        // Request is for the docs dir
        return 'nodejs/docs/';
      }

      // `/docs/vX.X.X` at a minimum (or at least `/docs/asdfnsdahf`)

      if (docsDirectory.includes(params.version)) {
        // Older version, docs actually exist in the docs directory
        return `nodejs/docs/${params.version}/${params.filePath ?? ''}`;
      }

      // Newer version: /docs/... links are symlinked to the release dir
      return `nodejs/release/${params.version}/docs/${params.filePath ?? ''}`;
    }
  );
  router.all(
    '/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );
  router.all(
    '/dist/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );
  router.all(
    '/download/release/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );
  router.all(
    '/download/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );

  router.all(
    '/dist/:filePath+?',
    buildR2SubrouterMiddleware(
      request => `nodejs/release/${request.params.filePath ?? ''}`
    )
  );

  router.all(
    '/download/:filePath+?',
    buildR2SubrouterMiddleware(
      request => `nodejs/${request.params.filePath ?? ''}`
    )
  );

  router.all(
    '/api/:filePath+?',
    buildR2SubrouterMiddleware(
      request =>
        `nodejs/release/${latestVersions.latest}/docs/api/${request.params.filePath ?? ''}`
    )
  );

  // `/metrics/...`, `/node-config-schema.json`, `/llms.txt`, ...
  router.all(
    '*',
    buildR2SubrouterMiddleware(
      // Substring to cut off the leading /
      request => request.urlObj.pathname.substring(1)
    )
  );

  return router;
}
