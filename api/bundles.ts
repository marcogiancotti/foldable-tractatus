/* Vercel Function: encrypted-bundle store. See backend/vercel.ts. */

import { turso } from '../backend/turso.ts';
import { createBundlesHandler } from '../backend/vercel.ts';

export default { fetch: createBundlesHandler(turso()) };
