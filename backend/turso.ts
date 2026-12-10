/*
  Turso client for the Vercel functions. TURSO_DATABASE_URL and
  TURSO_AUTH_TOKEN are runtime environment variables of the Vercel project
  (see DEPLOY.md). The /web build of the client talks to Turso over HTTP.
*/

import { createClient } from '@libsql/client/web';

export const turso = () =>
  createClient({
    url: process.env.TURSO_DATABASE_URL!,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
