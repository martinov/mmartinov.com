import { defineConfig, envField, fontProviders } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import preact from "@astrojs/preact";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  site: "https://mmartinov.com",
  // Images are only used on prerendered pages, so sharp optimises them at build
  // time and no IMAGES binding is needed. No Astro sessions, so no SESSION KV.
  adapter: cloudflare({ imageService: "compile" }),
  session: false,
  // Emit about.html (not about/index.html) so Cloudflare serves /about without
  // redirecting to /about/, matching the canonical URLs and sitemap
  build: { format: "file" },
  trailingSlash: "never",
  integrations: [
    preact(),
    // Lists every page route (404/500 excluded by the integration). No lastmod:
    // the build date is all it would know, and that changes on every deploy.
    sitemap(),
  ],
  // Self-hosted from /_astro/ at build time; no requests to Google at runtime
  fonts: [
    {
      provider: fontProviders.google(),
      name: "Newsreader",
      cssVariable: "--font-newsreader",
      weights: [400, 600, 700],
      styles: ["normal", "italic"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["Georgia", "Times New Roman", "serif"],
      options: { experimental: { variableAxis: { opsz: [["6", "72"]] } } },
    },
    {
      provider: fontProviders.google(),
      name: "DM Sans",
      cssVariable: "--font-dm-sans",
      weights: [400, 500, 600, 700],
      styles: ["normal", "italic"],
      subsets: ["latin", "latin-ext"],
      fallbacks: [
        "-apple-system",
        "BlinkMacSystemFont",
        "Segoe UI",
        "sans-serif",
      ],
      options: { experimental: { variableAxis: { opsz: [["9", "40"]] } } },
    },
  ],
  vite: {
    plugins: [tailwindcss()],
    // In dev, @preact/preset-vite injects `import "preact/devtools"` into hook
    // components but only pre-bundles it for the client. Without this, SSR
    // discovers it mid-request on a cold cache, re-optimizes, and the reload
    // leaves two Preact instances: "Cannot read properties of undefined
    // (reading '__H')".
    environments: {
      ssr: {
        optimizeDeps: { include: ["preact/devtools"] },
      },
    },
  },
  env: {
    schema: {
      RESEND_API_KEY: envField.string({ context: "server", access: "secret" }),
      // Resend's API everywhere but the e2e tests, which point it at a local
      // stub. Optional here so a build or a local .env without it still works;
      // cloudflare.config.ts makes it required for a deploy.
      RESEND_API_URL: envField.string({
        context: "server",
        access: "secret",
        optional: true,
      }),
      ANTISPAM_SECRET_KEY: envField.string({
        context: "server",
        access: "secret",
      }),
    },
  },
});
