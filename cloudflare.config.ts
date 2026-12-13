import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  // The MMartinov Ltd. Cloudflare account, which also holds the mmartinov.com zone
  accountId: "23793b142edda74da41d51bc1f915789",
  worker: {
    name: "mmartinov-com",
    compatibilityDate: "2026-10-01",
    // Served only on mmartinov.com; the workers.dev copy would duplicate the site
    workersDev: false,
    // Keep preview URLs for feature branches (they default to following workersDev)
    previewUrls: true,
    observability: {
      enabled: true,
    },
    env: {
      // The astro:env secrets in astro.config.ts. The Worker sees only declared
      // bindings, and a deploy fails while any of these is unset, so production
      // and the Preview base config set all three (docs/02-deployment.md)
      RESEND_API_KEY: bindings.secret(),
      ANTISPAM_SECRET_KEY: bindings.secret(),
      RESEND_API_URL: bindings.secret(),
      // Contact form throttle: about two submissions per minute per IP. The
      // namespace is unique in the account, so no other Worker shares its counters
      CONTACT_LIMITER: bindings.rateLimit({
        namespace: "1002",
        simple: { limit: 2, period: 60 },
      }),
    },
  },
});
