import latestVersions from '../constants/latestVersions.json' assert { type: 'json' };
import { MethodNotAllowedMiddleware } from '../middleware/methodNotAllowedMiddleware';
import { NotFoundMiddleware } from '../middleware/notFoundMiddleware';
import { OptionsMiddleware } from '../middleware/optionsMiddleware';
import { R2Middleware } from '../middleware/r2Middleware';
import { RedirectionMiddleware } from '../middleware/redirectionMiddleware';
import { SubtitutionMiddleware } from '../middleware/subtituteMiddleware';
import { ThrowMiddleware } from '../middleware/throwMiddleware';
import type { Router } from './router';

export function registerRoutes(router: Router): void {
  const r2Middleware = new R2Middleware();

  const corepackRedirectMiddleware = new RedirectionMiddleware(
    'https://github.com/nodejs/corepack#readme'
  );

  router.options('*', new OptionsMiddleware());

  router.head('/metrics/:filePath+?', r2Middleware);
  router.get('/metrics/:filePath+?', r2Middleware);

  router.all('/api/corepack.html', corepackRedirectMiddleware);
  router.all('/docs/latest/api/corepack.html', corepackRedirectMiddleware);

  // Register routes for latest releases (e.g. `/dist/latest/`)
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

  router.head('/node-config-schema.json', r2Middleware);
  router.get('/node-config-schema.json', r2Middleware);

  router.head('/llms.txt', r2Middleware);
  router.get('/llms.txt', r2Middleware);

  router.head('/dist/docs/*', r2Middleware);
  router.get('/dist/docs/*', r2Middleware);

  router.head('/download/release/docs/*', r2Middleware);
  router.get('/download/release/docs/*', r2Middleware);

  router.head('/dist/*', r2Middleware);
  router.get('/dist/*', r2Middleware);

  router.head('/download/*', r2Middleware);
  router.get('/download/*', r2Middleware);

  router.head('/api/*', r2Middleware);
  router.get('/api/*', r2Middleware);

  router.head('/docs/*', r2Middleware);
  router.get('/docs/*', r2Middleware);

  router.post('/_throw', new ThrowMiddleware());

  router.get('*', new NotFoundMiddleware());

  router.all('*', new MethodNotAllowedMiddleware());
}

export * from './router';
