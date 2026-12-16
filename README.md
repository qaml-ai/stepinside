# stepinside

Paste a public listing URL (including Zillow) or enter a street address with
city and state to generate a walkable 3D tour. The tour and address are public.

## Layout

- `worker.js` is the Cloudflare Worker entry point. It handles redirects and
  content types and exports the `TourJob` Durable Object.
- `index.js` is the bundled Worker built from `src/*` modules. This snapshot
  includes the bundle but omits the original `src/` tree.
- `launch.js` handles admissions, Turnstile verification and email.
  `previews.js` provides gallery and preview helpers.
- `public/` contains the site, static viewer and assets.
- `tests/` contains scripts for login, launch, plan rendering and viewer controls.

## Run locally

With Wrangler installed, run `wrangler dev` from the repo root and open the
local URL it prints. The bundled Worker needs no build step.

For email sign-in and tour generation, create a root `.dev.vars` file and
replace these placeholders with your own settings.

```dotenv
CAMELRUN_API_KEY=your-key-here
TURNSTILE_SITEKEY=your-site-key-here
TURNSTILE_SECRET=your-secret-here
```

The Turnstile site key is public. Keep both secrets out of version control.
Sign-in also requires access to the login link sent through the email binding.

Tour generation requires camelRun access to `gpt-6.3-astra`. The Worker
looks up the model automatically unless you set `CAMELRUN_MODEL`.
`BOAT_API_KEY` enables optional scene baking. Baking also requires the archive
`private/baker-v1.tar.gz` in the `SCENES` bucket. The bundle lists
`CONTEXT_API_KEY` and `FIRECRAWL_API_KEY` in unused scraper definitions.

## Cloudflare configuration

`wrangler.jsonc` binds `ASSETS` to `public/`, `JOBS` to `TourJob` and
`SCENES` to the R2 bucket `zillow-to-3d-scenes`. It also configures
`LOGIN_LIMIT` for rate limiting, `EMAIL` for sending mail and the
`NOTIFY_FROM` sender variable.

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled code.
Third-party assets retain their own licenses. See the
`*-LICENSE.txt` files in `public/fonts/` and `public/glb/fonts/`,
`public/glb/vendor/LICENSE.txt` and `public/glb/textures/credits.json`.
