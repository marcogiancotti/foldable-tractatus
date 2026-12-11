/*
  Vercel adapter for the encrypted-bundle store (spec §7).

  The two functions under api/ are thin wiring over this module. It maps the
  public /api routes to the paths that core.ts serves and guards the cleanup
  route. The SQLite client is injected, as in core.ts, so the tests run against
  an in-memory libsql database.

  Public routes (same origin as the app):
    POST /api/bundles      → core POST /bundles
    GET  /api/bundles/:id  → core GET  /bundles/:id
    GET  /api/cleanup      → daily Vercel schedule, Authorization: Bearer CRON_SECRET
*/

import { cleanupExpired, createNotesStore, type SqliteClient, type StoreConfig } from './core.ts';

type Handler = (req: Request) => Promise<Response>;

/*
  vercel.json rewrites /api/bundles/:id to the api/bundles function and passes
  the id as a query parameter. The path in the request URL after a rewrite is
  not specified, so both forms are accepted.
*/
export function storePath(url: URL): string {
  const path = url.pathname.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '');
  const id = url.searchParams.get('id');
  return path === '/bundles' && id !== null ? `/bundles/${encodeURIComponent(id)}` : path;
}

export function createBundlesHandler(sqlite: SqliteClient, config: StoreConfig = {}): Handler {
  const store = createNotesStore(sqlite, config);
  return async (req) => {
    const url = new URL(req.url);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    return store(
      new Request(new URL(storePath(url), url.origin), {
        method: req.method,
        headers: req.headers,
        body: hasBody ? await req.text() : undefined,
      }),
    );
  };
}

export function createCleanupHandler(
  sqlite: SqliteClient,
  cronSecret: string | undefined,
  config: StoreConfig = {},
): Handler {
  return async (req) => {
    if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
      return new Response('Unauthorized', { status: 401 });
    }
    await cleanupExpired(sqlite, config);
    return new Response('ok');
  };
}
