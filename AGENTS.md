# mmartinov.com

Martin Martinov's personal portfolio site, built with Astro 7, Preact (for the one interactive island), and Tailwind CSS 4. It runs on Cloudflare Workers via the `@astrojs/cloudflare` adapter, configured in `cloudflare.config.ts` and deployed with Cloudflare's `cf` CLI. Commands are the `package.json` scripts; `pnpm dev` and `pnpm preview` run in workerd, the Workers runtime.

Look up Astro 7, adapter and integration APIs in Context7 first; reading `node_modules` types is the fallback.

Each issue gets its own short-lived branch, cut from a freshly fetched `origin/main`, and lands through a PR into `main` whose body says `Closes #N`. Check the current branch before committing: a branch whose PR is already merged is dead, and commits on it never reach `main`. Before merging, check that CI is green and look at any preview the PR gets when the change is visible; both are advisory, since nothing technically blocks a merge. Pushes to `main` deploy to production (`docs/02-deployment.md`), so merge only what you would ship. Delete the branch after the merge. Renovate merges its own minor and patch updates, and vulnerability fixes, once every check on the PR has passed (`renovate.json`); its major updates wait for a human.

Review rules live in `CODING_STANDARDS.md`; issue readiness and decisions in `docs/agents/issue-tracker.md`.

## Architecture

### Astro Patterns

- **Pages**: File-based routing in `src/pages/`
  - Page routes: `index.astro`, `about.astro`, `work.astro`, `audit.astro`, `contact.astro`, `404.astro`
  - Sitemap: `@astrojs/sitemap` (`astro.config.ts`) lists every page route in `/sitemap-index.xml` (it drops `/404` itself); a new page needs no sitemap change. `public/_redirects` sends the old `/sitemap.xml` there.

- **Rendering**: Static by default. Pages are prerendered at build time and served as static assets.
  - Every page is prerendered, `contact.astro` included. The only per-request rendering is the `ContactFormIsland` server island (`server:defer`, fetched from `/_server-islands/ContactFormIsland`), which mints a fresh anti-spam token per visit, plus the contact action. Both run in the Worker.
  - The island's fallback slot is the same `ContactForm` markup, `inert`, so loading causes no layout shift. Server islands need JS, so a `<noscript>` block hides the fallback and points to booking/email instead.

- **Actions**: `src/actions/index.ts` defines the `contact` Astro Action (`accept: "form"`, Zod schema `contactInput` from `src/lib/contact.ts`). It is a thin adapter: it lazily imports the secrets and the `CONTACT_LIMITER` binding, reads the visitor IP from `CF-Connecting-IP`, calls `submitContact(input, dependencies)` in `src/lib/contact.ts`, and maps the result to an `ActionError` through `CONTACT_ERRORS`. The island calls it via `actions.contact(formData)`; there is no native-form fallback, since `/contact` is static and a POST to it returns 405.
  - `submitContact` runs, in order: honeypot, anti-spam token (`tokenProblem()` in `src/lib/antispam.ts`), rate limit, Resend. Astro checks the fields against `contactInput` before the handler runs, so invalid fields and rejected spam reach neither the limiter nor Resend. The clock, `fetch` and the limiter are passed in; tests replace only those.
  - The rate limit is 2 accepted submissions per 60 seconds per IP (`CONTACT_LIMITER` in `cloudflare.config.ts`) and reports `TOO_MANY_REQUESTS`. If the limiter throws, the submission goes through.
  - A Resend rejection or a failed request to Resend reports `BAD_GATEWAY`, the only code that shows the "email me directly" fallback. Anything else that throws surfaces as Astro's `INTERNAL_SERVER_ERROR`.

- **Layout**: `src/layouts/BaseLayout.astro` holds the HTML shell, SEO/OG meta tags, fonts, analytics, Schema.org data, header and footer. Every page wraps its content in it and passes `title` and `description`; canonical/OG URLs and the active nav item come from `Astro.url` and `site` in `astro.config.ts`.

- **Components**: `src/components/`
  - `.astro` components are server-only and ship no JS (`Header`, `Footer`, `Section`, `Button`)
  - `ContactForm.tsx` is the only Preact island, hydrated with `client:load` inside the `ContactFormIsland.astro` server island, which passes it the anti-spam token
  - Button styles live in `src/lib/button.ts` (`buttonClass()`), shared by `Button.astro` and the island

- **Images**: source images live in `src/assets/` and are optimised by `astro:assets` at build time. `public/` is for files that need a stable URL, such as the OG images.

### Content

All site content lives in `src/content/`, collection entries included, kept separate from presentation; pages import it and map it to components.

- Page copy: one TypeScript file per page (`home.ts`, `about.ts`, `work.ts`, …) exporting plain objects/arrays.
- Case studies: the `work` content collection, one YAML file per case study in `src/content/case-studies/` (file name = id = `/work#<id>` anchor). `src/content.config.ts` holds the strict Zod schema, checked against every entry at build time; `work.astro` reads them with `getCollection("work")`, sorted by `order`. A new section type needs a schema field in `src/content.config.ts` and markup in `work.astro`.

### Workers Runtime Gotchas

- `Date` is frozen at the epoch while modules load. Never compute dates at module scope (e.g. a copyright year in a content file); compute them inside component frontmatter or request handlers.
- `astro:env/server` reads every secret when the module loads, and builds (Cloudflare Workers Builds included) have no secrets. Anything reachable from a prerendered page must import it lazily, inside a handler or component frontmatter: `const { X } = await import("astro:env/server")`. `/contact` reaches it through `ContactFormIsland` and through `ContactForm`'s `astro:actions` import of `src/actions/index.ts`. CI (`.github/workflows/ci.yml`) builds without `.env`, so a top-level import fails the PR check.
- Bindings come from `import { env } from "cloudflare:workers"`, imported lazily like the secrets and typed in `src/env.d.ts`.
- With `build.format: "file"`, Astro strips `.html` from request paths before routing, and Cloudflare's asset routing redirects `*.html` to the extensionless path.

### Styling

- Tailwind CSS 4 via the `@tailwindcss/vite` plugin
- Global CSS in `src/styles/global.css` (imported by `BaseLayout.astro`); element defaults sit in `@layer base` (see `CODING_STANDARDS.md`). Headings take their font, weight (600), color and line-height (1.2, via `--tw-leading`, which `text-*` sizes read) from the base rule; add a class to a heading only to deviate from it.
- Typography: Newsreader (display/headings), DM Sans (body text), self-hosted via the Astro Fonts API (`fonts` in `astro.config.ts`, `<Font>` in `BaseLayout.astro`). `--font-display` / `--font-body` are registered in `@theme` in `global.css` (pointing at the generated variables), so `font-display` / `font-body` utilities exist. Headings get `--font-display` from the base rule; use the `font-display` class elsewhere, not inline `font-family` styles.
- Design: Professional minimal aesthetic with generous whitespace

### Third-Party Services

- **Analytics**: Self-hosted Plausible at `analytics.mmartinov.com`, script injected in `BaseLayout.astro` head
- **Email**: Resend REST API via native `fetch` (no SDK), from the verified domain `contact@notifications.mmartinov.com`. Sent from the `contact` action in `src/actions/index.ts`; the payload is built by `buildContactEmail()` in `src/lib/contact.ts`

### Secrets

Declared with `astro:env` in `astro.config.ts` and imported lazily from `astro:env/server` (see Workers Runtime Gotchas). Each is also a `bindings.secret()` in `cloudflare.config.ts`: the Worker sees only declared bindings, and `cf` refuses to deploy while a declared secret is unset. So a new secret goes in both files and gets set in production and the Preview base config before it ships.

- `RESEND_API_KEY` - Resend API key
- `ANTISPAM_SECRET_KEY` - HMAC key for contact-form anti-spam tokens
- `RESEND_API_URL` - Email endpoint: `https://api.resend.com/emails` everywhere except the e2e tests, which point it at their stub

Locally they are read from `.env` (see `.env.example`). **`pnpm dev` and `pnpm preview` use the real keys in `.env`, so submitting the contact form locally sends a real email.** Shell env vars override `.env`, so to exercise the send-failure path run `RESEND_API_KEY=invalid pnpm dev`. A `.dev.vars` file would replace both, so don't create one. In production they are Worker secrets: `pnpm cf workers secrets update <NAME> --worker mmartinov-com`. Worker Previews don't inherit them, and `cf` can't set Preview secrets, so the Preview base config goes through a one-off Wrangler (`docs/02-deployment.md`, section 3). A Preview's contact form sends real email too.

## Testing

- Vitest (`pnpm test`) covers `src/**/*.test.ts`; Playwright lives in `tests/`, with its own `tsconfig.json` but the root's dependencies (`pnpm test:e2e` is `playwright test -c tests`). `tests/` is not a pnpm workspace package: `cf`'s framework detection fails at a workspace root, so the repository stays a single package. Run `pnpm build` before `pnpm test:e2e`.
- E2E tests cover routes, navigation and contact-form success, failure and rate limiting on desktop and mobile. Each contact test sends its own random `CF-Connecting-IP`, so parallel tests don't share the rate limit. They serve the build with `astro preview --host 127.0.0.1 --ignore-lock` and a local Resend stub; the dummy secrets come from the preview's environment, which wins over `.env`. Never switch them to real credentials or reuse a manually started server: local `.env` contains real email keys.
- CI builds without `.env`, then runs Playwright with no repository secrets. The suite only targets its own local Worker; it does not accept `BASE_URL`.

## Important Conventions

### Dependency Management

- `@astrojs/preact` requires Preact 10.x, and `@astrojs/check` requires TypeScript ≤ 6. Check peer dependencies before bumping. `renovate.json` holds both at those majors; remove a hold once the integration's peer range allows the next major.
- Native builds are allow-listed in `pnpm-workspace.yaml` (`esbuild`, `workerd`)
- Pin dependencies to exact versions; Renovate proposes upgrades. For new dependencies, use the latest stable release allowed by the supply-chain cooldown.

### Email Configuration

When modifying email functionality (`buildContactEmail()` in `src/lib/contact.ts`, sent from `src/actions/index.ts`):

- `from` field MUST use `@notifications.mmartinov.com` (verified domain in Resend)
- `to` field: `me@mmartinov.com`
- `reply_to` field: User's submitted email for direct replies

## Deployment

Cloudflare Workers, Worker name `mmartinov-com` (`cloudflare.config.ts`), deployed by Workers Builds with `cf deploy` and `cf previews deploy`: production from `main`, Worker Previews from every other branch at `https://<branch>-mmartinov-com.mmartinov.workers.dev`. Read `docs/02-deployment.md` before changing the deploy workflow, secrets or Workers Builds settings; `docs/04-deployment-history.md` is history only.

## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues via the `gh` CLI. Check an issue's state label before implementing it: only `ready-for-agent` is yours to build. Read one with `gh issue view <n> --json title,body,labels,comments`; in a non-interactive shell `--comments` prints only the comments, without the body. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context — `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
