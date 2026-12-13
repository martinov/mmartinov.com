import { defineConfig } from "@playwright/test";
import { RESEND_API_URL, RESEND_STUB_URL } from "./src/resend.ts";

const PREVIEW_URL = "http://127.0.0.1:8781";

// Test secrets for the served build: the contact form sends its email to the
// Resend stub, never to Resend. The Cloudflare Vite plugin lets the process
// environment win over a local .env, and CI needs no secrets at all.
const PREVIEW_SECRETS = {
  ANTISPAM_SECRET_KEY: "e2e-antispam-secret",
  RESEND_API_KEY: "re_e2e_stub",
  RESEND_API_URL,
};

export default defineConfig({
  testDir: "e2e",
  // Next to this file, not in the directory Playwright is started from
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  webServer: [
    {
      command: "node src/resend-stub.ts",
      url: `${RESEND_STUB_URL}/__emails`,
      reuseExistingServer: false,
    },
    {
      // --ignore-lock keeps it in the foreground (Astro backgrounds a preview
      // it thinks an agent started) and lets it run next to a `pnpm preview`
      // started by hand. --host matches PREVIEW_URL: the default, localhost,
      // is IPv6-only on the CI runner
      command:
        "pnpm --dir .. exec astro preview --host 127.0.0.1 --port 8781 --ignore-lock",
      env: { ...process.env, ...PREVIEW_SECRETS },
      // On the CI runner the preview only came up with its output piped; it
      // also puts the Worker's log next to a failing test
      stdout: "pipe",
      url: PREVIEW_URL,
      // Never reuse: a preview started by hand reads .env and would send the
      // contact tests' email through Resend for real
      reuseExistingServer: false,
    },
  ],
  use: {
    baseURL: PREVIEW_URL,
    browserName: "chromium",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    {
      name: "mobile",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
