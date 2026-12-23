import latestVersions from '../constants/latestVersions.json' assert { type: 'json' };
import docsDirectory from '../constants/docsDirectory.json' assert { type: 'json' };
import { MethodNotAllowedMiddleware } from '../middleware/methodNotAllowedMiddleware';
import { NotFoundMiddleware } from '../middleware/notFoundMiddleware';
import { OptionsMiddleware } from '../middleware/optionsMiddleware';
import { buildR2Middleware } from '../middleware/r2Middleware';
import { RedirectionMiddleware } from '../middleware/redirectionMiddleware';
import { SubtitutionMiddleware } from '../middleware/subtituteMiddleware';
import { ThrowMiddleware } from '../middleware/throwMiddleware';
import type { Router } from './router';

export function registerRoutes(router: Router): void {
  router.options('*', new OptionsMiddleware());

  const corepackRedirectMiddleware = new RedirectionMiddleware(
    'https://github.com/nodejs/corepack#readme'
  );
  router.all('/api/corepack.html', corepackRedirectMiddleware);
  router.all('/docs/latest/api/corepack.html', corepackRedirectMiddleware);
  router.all('/dist/docs/latest/api/corepack.html', corepackRedirectMiddleware);
  router.all(
    '/download/release/docs/latest/api/corepack.html',
    corepackRedirectMiddleware
  );

  // Register routes for latest releases (e.g. `/dist/latest/`). We feed these
  // back into our router with whatever their actual version number is
  for (const branch in latestVersions) {
    const latestVersion = latestVersions[branch as keyof typeof latestVersions];
    const subtitutionMiddleware = new SubtitutionMiddleware(
      router,
      branch,
      latestVersion
    );

    router.head(`/dist/${branch}*`, subtitutionMiddleware);
    router.get(`/dist/${branch}*`, subtitutionMiddleware);

    router.head(`/dist/docs/${branch}*`, subtitutionMiddleware);
    router.get(`/dist/docs/${branch}*`, subtitutionMiddleware);

    router.head(`/download/release/docs/${branch}*`, subtitutionMiddleware);
    router.get(`/download/release/docs/${branch}*`, subtitutionMiddleware);

    router.head(`/download/release/${branch}*`, subtitutionMiddleware);
    router.get(`/download/release/${branch}*`, subtitutionMiddleware);

    router.head(`/download/docs/${branch}*`, subtitutionMiddleware);
    router.get(`/download/docs/${branch}*`, subtitutionMiddleware);

    router.head(`/docs/${branch}*`, subtitutionMiddleware);
    router.get(`/docs/${branch}*`, subtitutionMiddleware);
  }

  const mainlineReleaseDocsDirectoryMiddleware = buildR2Middleware(
    ({ params }) => {
      if (!params.version) {
        // Request is for the docs dir
        return 'nodejs/docs/';
      }

      // `/docs/vX.X.X` at a minimum (or at least `/docs/asdfnsdahf`)

      if (docsDirectory.includes(params.version)) {
        // Older version, so the docs actually exist in the docs directory
        return `nodejs/docs/${params.version}/${params.filePath ?? ''}`;
      }

      // Newer version, /docs/... links are symlinked to the release dir
      return `nodejs/release/${params.version}/docs/${params.filePath ?? ''}`;
    }
  );
  router.getAndHead(
    '/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );
  router.getAndHead(
    '/dist/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );
  router.getAndHead(
    '/download/release/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );
  router.getAndHead(
    '/download/docs/:version?/:filePath+?',
    mainlineReleaseDocsDirectoryMiddleware
  );

  router.getAndHead(
    '/dist/:filePath+?',
    buildR2Middleware(
      request => `nodejs/release/${request.params.filePath ?? ''}`
    )
  );

  router.getAndHead(
    '/download/:filePath+?',
    buildR2Middleware(request => `nodejs/${request.params.filePath ?? ''}`)
  );

  router.getAndHead(
    '/api/:filePath+?',
    buildR2Middleware(
      request =>
        `nodejs/release/${latestVersions.latest}/docs/api/${request.params.filePath ?? ''}`
    )
  );

  // For routes that don't need any special path rewriting. We just need to
  // trim the leading `/` off.
  const regularR2RouteHandler = buildR2Middleware(request =>
    request.urlObj.pathname.substring(1)
  );
  router.getAndHead('/metrics/:filePath+?', regularR2RouteHandler);
  router.getAndHead('/node-config-schema.json', regularR2RouteHandler);
  router.getAndHead('/llms.txt', regularR2RouteHandler);

  router.post('/_throw', new ThrowMiddleware());

  router.get('*', new NotFoundMiddleware());

  router.all('*', new MethodNotAllowedMiddleware());
}

export * from './router';
