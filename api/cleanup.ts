/* Vercel Function: daily TTL cleanup (schedule in vercel.json). See backend/vercel.ts. */

import { turso } from '../backend/turso.ts';
import { createCleanupHandler } from '../backend/vercel.ts';

export default { fetch: createCleanupHandler(turso(), process.env.CRON_SECRET) };
