/*
  Vercel adapter tests: route mapping and the cleanup guard, against a real
  in-memory libsql database.
*/

import { createClient, type Client } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SqliteClient } from './core';
import { createBundlesHandler, createCleanupHandler, storePath } from './vercel';

const DAY = 24 * 60 * 60 * 1000;
const BASE = 'https://app.example';
const iv = btoa(String.fromCharCode(...new Uint8Array(12)));
const data = btoa('some opaque ciphertext bytes');

let db: Client;
let now: number;
let sqlite: SqliteClient;

beforeEach(() => {
  db = createClient({ url: ':memory:' });
  now = 1_700_000_000_000;
  sqlite = { execute: (stmt) => db.execute(stmt as never) as never };
});

afterEach(() => db.close());

async function save(bundles: (req: Request) => Promise<Response>): Promise<string> {
  const res = await bundles(
    new Request(`${BASE}/api/bundles`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({ iv, data }),
    }),
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

describe('storePath', () => {
  it('maps the public routes to the core paths', () => {
    expect(storePath(new URL(`${BASE}/api/bundles`))).toBe('/bundles');
    expect(storePath(new URL(`${BASE}/api/bundles/abc`))).toBe('/bundles/abc');
    expect(storePath(new URL(`${BASE}/api/bundles?id=abc`))).toBe('/bundles/abc');
  });

  it('does not let an id escape its path segment', () => {
    expect(storePath(new URL(`${BASE}/api/bundles?id=a/b`))).toBe('/bundles/a%2Fb');
  });
});

describe('bundles handler', () => {
  it('round-trips a bundle through both forms of the read route', async () => {
    const bundles = createBundlesHandler(sqlite, { now: () => now });
    const id = await save(bundles);

    for (const url of [`${BASE}/api/bundles/${id}`, `${BASE}/api/bundles?id=${id}`]) {
      const res = await bundles(new Request(url));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ iv, data });
    }
  });

  it('keeps the client IP for the write rate limit', async () => {
    const bundles = createBundlesHandler(sqlite, { now: () => now, writesPerHour: 1 });
    await save(bundles);
    const res = await bundles(
      new Request(`${BASE}/api/bundles`, {
        method: 'POST',
        headers: { 'x-forwarded-for': '1.2.3.4' },
        body: JSON.stringify({ iv, data }),
      }),
    );
    expect(res.status).toBe(429);
  });

  it('answers 404 for an unknown id and for other paths', async () => {
    const bundles = createBundlesHandler(sqlite);
    expect((await bundles(new Request(`${BASE}/api/bundles/${'x'.repeat(22)}`))).status).toBe(404);
    expect((await bundles(new Request(`${BASE}/api/other`))).status).toBe(404);
  });
});

describe('cleanup handler', () => {
  const call = (handler: (req: Request) => Promise<Response>, auth?: string) =>
    handler(
      new Request(`${BASE}/api/cleanup`, { headers: auth ? { authorization: auth } : undefined }),
    );

  it('rejects a request without the cron secret', async () => {
    const cleanup = createCleanupHandler(sqlite, 'secret');
    expect((await call(cleanup)).status).toBe(401);
    expect((await call(cleanup, 'Bearer wrong')).status).toBe(401);
  });

  it('rejects every request when no secret is configured', async () => {
    const cleanup = createCleanupHandler(sqlite, undefined);
    expect((await call(cleanup, 'Bearer undefined')).status).toBe(401);
  });

  it('deletes expired bundles when the secret matches', async () => {
    const config = { now: () => now };
    const bundles = createBundlesHandler(sqlite, config);
    await save(bundles);
    now += 91 * DAY;

    expect((await call(createCleanupHandler(sqlite, 'secret', config), 'Bearer secret')).status).toBe(200);
    const left = await db.execute('SELECT COUNT(*) AS c FROM bundles');
    expect(Number(left.rows[0].c)).toBe(0);
  });
});
