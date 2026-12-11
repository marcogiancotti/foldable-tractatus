# Deploying the Foldable Tractatus

Two independent pieces: a static frontend and an optional tiny backend for the
encrypted "Share pins & notes" feature. **The app is fully functional without
the backend** — leave `VITE_SYNC_ENDPOINT` unset and the sync row simply
doesn't appear. Deploy section 1 alone unless you want cloud sync.

## 1. Frontend → any static host

The build output is a plain static bundle in `dist/`, so any static host works
(Vercel, Netlify, Cloudflare Pages, GitHub Pages, an S3 bucket, …). On Vercel
the Vite preset is auto-detected and its defaults are correct:

- Build command: `npm run build`
- Output directory: `dist`
- Node version: see `.nvmrc`

The app needs no rewrite/redirect rules — it is a single page whose entire
view state lives in the query string, so there are no client-side routes. The
committed `vercel.json` sets response headers (`nosniff`, a referrer policy, and
a short cache on `robots.txt`/`sitemap.xml`); its one rewrite and its schedule entry
belong to the optional backend (section 2).

The author's deployment is <https://foldabletractatus.aethermug.com>.

### The canonical origin is written down twice

`index.html` hardcodes `<link rel="canonical">` because it is static HTML parsed
before any JS runs, and `src/lib/site.ts` exports the same origin as `SITE_URL`
for the sitemap, the footer and the JSON-LD. **If you fork this to your own
domain, change both.** The prerender plugin compares them and fails the build on
a mismatch, so you cannot ship a canonical pointing at someone else's site by
accident — but a build that fails for that reason is telling you to edit
`index.html`, not to delete the check.

Also set the custom domain as the **primary** domain in the host's dashboard, so
the `*.vercel.app` hostname redirects to it rather than serving a second copy of
the site.

### SEO surface

`npm run build` bakes the complete 526-statement text into `dist/index.html` —
see `vite/prerender.ts` for why and how. This makes the document **170 KB
(43 KB gzipped)** instead of ~7 KB, which is the deliberate cost of being
readable by crawlers that do not execute JavaScript; the JS bundle it sits
beside is 205 KB gzipped. `vite/prerender.test.ts` guards the output.

The same build step emits `dist/sitemap.xml`, listing `/` only — every other URL
is a query-string variant that canonicalises back to it. `public/robots.txt`
allows all crawlers including the answer engines, deliberately.

`public/og-image.png` is the social card, rasterised from `assets/og-image.svg`.
It is committed rather than generated at build time. To regenerate it after
editing the SVG:

```sh
inkscape assets/og-image.svg --export-type=png \
  --export-filename=public/og-image.png --export-width=1200 --export-height=630
```

### Fonts

Webfonts are **self-hosted** from `public/fonts/` and declared in
`src/styles/fonts.css`. They used to come from two blocking `fonts.googleapis.com`
stylesheets, which put a third-party DNS + TLS + round-trip ahead of first text
paint and disclosed every reader's IP to Google — odd for a project whose
analytics are deliberately self-hosted. Both files are committed, so a clone
needs neither network nor Python to build.

To change the font stack, edit and run `scripts/build-fonts.sh` (needs `curl` and
`fonttools`), then commit its output. Read its header comment first — subsetting
an icon font is not the obvious operation it looks like, and getting it wrong
produces a UI that renders the literal word `chevron_right`. `vite/fonts.test.ts`
fails if a component references an icon the committed subset does not carry, which
is the tripwire for "someone added an icon and did not re-run the script".

Preview deployments need no `robots.txt` special-casing: Vercel serves them with
`X-Robots-Tag: noindex` already. Worth confirming once with `curl -I` on a
preview URL if you deploy elsewhere.

After the first deploy, submit the sitemap in Google Search Console and Bing
Webmaster Tools. Nothing in the build causes indexing on its own.

### Deploying without a Git integration

Connecting a host to a Git provider is a convenience, not a requirement.
`.github/workflows/` deploys this project on a Vercel **token** instead:
`deploy.yml` on every push to `main`, `preview.yml` per pull request. Both
address the Vercel project by id, so its domain and dashboard environment
variables need no change.

Three repository secrets are needed. `VERCEL_TOKEN` comes from Vercel's Account
Settings → Tokens; the other two are printed into `.vercel/project.json`
(gitignored) by running `vercel link` once against the existing project:

```
VERCEL_TOKEN  VERCEL_ORG_ID  VERCEL_PROJECT_ID
```

`vercel pull` fetches the project's environment before building, so build-time
variables keep working. If the project also has a Git integration connected,
disconnect it, or every commit deploys twice.

To enable cloud sync, deploy the backend (section 2), set the environment
variable `VITE_SYNC_ENDPOINT` to its URL and redeploy. It is a **build-time** variable:
changing it requires a rebuild, not just a restart.

## 2. Backend → Vercel Functions + Turso (free plans)

The store holds only opaque, client-encrypted ciphertext. It runs as two Vercel
Functions in the same project as the frontend, so the API is on the app's own
origin and needs no CORS:

- `api/bundles.ts` — `POST /api/bundles` and `GET /api/bundles/:id`
- `api/cleanup.ts` — `GET /api/cleanup`, called once a day by the `cleanup` schedule
  in `vercel.json`

The data is in a [Turso](https://turso.tech) database (hosted SQLite).

1. Create a Turso database, e.g. `tractatus-notes`, in the region nearest to
   the Vercel function region (AWS US East for the default `iad1`). Create a
   second one for preview deployments, so that tests do not write to production.
   The schema is created on the first request.
2. Create an auth token for each database.
3. Set the environment variables in the Vercel project:

   | Variable | Value | Environments |
   | --- | --- | --- |
   | `TURSO_DATABASE_URL` | the database's `libsql://` URL | Production, Preview (one database each) |
   | `TURSO_AUTH_TOKEN` | the database's token | Production, Preview (one token each) |
   | `CRON_SECRET` | a random string, 16 characters or more | Production |
   | `VITE_SYNC_ENDPOINT` | `/api` | Production, Preview |

   Vercel sends `CRON_SECRET` as a bearer token with each scheduled request, and
   `api/cleanup.ts` rejects every other caller.
4. Deploy, then verify:

   ```sh
   curl -X POST https://<your-domain>/api/bundles -d '{"iv":"AAAAAAAAAAAAAAAA","data":"AAAA"}'
   # → 201 {"id":"..."}
   curl https://<your-domain>/api/bundles/<id>
   # → 200 {"iv":"...","data":"..."}
   curl -i https://<your-domain>/api/cleanup
   # → 401
   ```

Free-plan fit: Turso's free plan (5 GB) holds far more 64 KiB-capped bundles
than the store collects; the 90-day TTL plus the daily schedule keeps it
self-cleaning; per-IP write rate-limiting (5/hour) guards the write path, and
Vercel overwrites `x-forwarded-for`, so a client cannot fake its address. On
the Vercel Hobby plan, a scheduled run starts within 15 minutes of its time.

Turso archives a free-plan database after 10 days without activity. The daily
cleanup queries the database, which keeps it active. If notes links fail and
the Turso dashboard shows the database as archived, run
`turso group unarchive default`.

Only `backend/vercel.ts`, `backend/turso.ts` and the two files in `api/` are
specific to Vercel and Turso — `core.ts` takes its SQLite client by injection,
so porting it to another runtime means writing a small adapter, not touching
the logic.

## 3. Analytics → self-hosted Plausible (optional)

Also **build-time** and also entirely optional: set both variables or neither.
With either one missing, no script is loaded and no request is made.

```
VITE_PLAUSIBLE_DOMAIN=<the site name as registered in your Plausible instance>
VITE_PLAUSIBLE_SRC=https://<your-plausible-host>/js/script.js
```

Add the site in your Plausible instance first, then register the custom events
from [`docs/analytics.md`](docs/analytics.md) as goals — unregistered events are
accepted but not shown. That document is also where the event catalogue and the
privacy rules live; read it before adding an event.

Only the standard `script.js` is required. Any CE variant works if you want
extras (`script.outbound-links.js`, etc.) — the custom events in this app are
sent through `window.plausible()` and need no particular variant.

> **First-party proxy (recommended).** Content blockers block requests to hosts
> whose path looks like `/js/script.js` from a known analytics domain, so a
> meaningful slice of readers is invisible. Serving the script and the event
> endpoint from your own origin avoids most of that. On Vercel, add a
> `vercel.json` rewriting a neutral path to your Plausible host and point
> `VITE_PLAUSIBLE_SRC` at the rewritten path:
>
> ```json
> {
>   "rewrites": [
>     { "source": "/stats/js/script.js", "destination": "https://<your-plausible-host>/js/script.js" },
>     { "source": "/stats/api/event", "destination": "https://<your-plausible-host>/api/event" }
>   ]
> }
> ```
>
> Both paths must be proxied: the script is useless without an endpoint to post
> to. Because the endpoint here is not at the location the script would assume,
> name it explicitly with the third, optional variable:
>
> ```
> VITE_PLAUSIBLE_SRC=/stats/js/script.js
> VITE_PLAUSIBLE_API=/stats/api/event
> ```
>
> `VITE_PLAUSIBLE_API` sets the script's `data-api` attribute and is needed only
> in this proxied case. Verify with the browser's network tab: loading the page
> should POST to your own origin and get a `202`.

## Local development

```sh
npm install
npm run dev        # app at localhost:5173
npm test           # derivation, matching, URL codec, crypto, backend, smoke
npm run build      # typecheck + production bundle in dist/
```

`npm run dev` serves the frontend only; it has no `/api` routes. To use sync
locally, run `vercel dev` in a linked project, with `VITE_SYNC_ENDPOINT=/api`
in a gitignored `.env` (copy `.env.example`).

The backend tests run the real SQL against an in-memory libsql database, so no
Turso account is needed for development.
