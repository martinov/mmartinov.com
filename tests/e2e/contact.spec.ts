import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { FAILED_REPLY_TO, sentEmails } from "../src/resend.ts";

const randomIp = () =>
  `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;

// Each test is its own visitor, so parallel tests don't share the
// two-per-minute rate limit. Only a local preview takes the IP from the request.
const openContact = async (page: Page, ip = randomIp()) => {
  await page.setExtraHTTPHeaders({ "CF-Connecting-IP": ip });
  await page.goto("/contact");
  await expect(page.locator("#confirm_email")).not.toHaveValue("");
};

const fillContact = async (page: Page, email = "visitor@example.test") => {
  const name = `Visitor ${randomUUID()}`;
  await page.getByLabel(/^Name/).fill(name);
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel("Company").fill("Example Ltd");
  await page
    .getByLabel("Brief description")
    .fill("Please help automate reporting.");
  await page.getByLabel("Preferred time").fill("Monday morning");
  return name;
};

// A freshly minted anti-spam token is deliberately rejected for three seconds.
const TOKEN_MIN_AGE_MS = 3000;

const send = (page: Page) =>
  page.getByRole("button", { name: "Send Message", exact: true }).click();

const submit = async (page: Page) => {
  await page.waitForTimeout(TOKEN_MIN_AGE_MS);
  await send(page);
};

// The local rate limiter counts in windows aligned to the wall clock, so a
// minute boundary between submissions resets its count. Submissions that must
// share a window are sent back to back, and not right before a boundary.
const RATE_LIMIT_WINDOW_MS = 60_000;
const BACK_TO_BACK_MS = 5000;
const waitOutRateLimitBoundary = async (page: Page) => {
  const left = RATE_LIMIT_WINDOW_MS - (Date.now() % RATE_LIMIT_WINDOW_MS);
  if (left < BACK_TO_BACK_MS) await page.waitForTimeout(left);
};

const directEmailLink = (page: Page) =>
  page.locator("form").getByRole("link", { name: "me@mmartinov.com" });

test("delivers a Contact Submission by email", async ({ page }) => {
  await openContact(page);
  const name = await fillContact(page);
  await submit(page);

  await expect(
    page.getByRole("heading", { name: "Message Sent!" }),
  ).toBeVisible();
  const email = (await sentEmails()).find(
    (entry) =>
      entry.payload.subject === `New Contact: ${name} from Example Ltd`,
  );
  expect(email).toMatchObject({
    path: "/emails",
    authorization: "Bearer re_e2e_stub",
    payload: {
      from: "Martin Martinov Website <contact@notifications.mmartinov.com>",
      to: ["me@mmartinov.com"],
      reply_to: ["visitor@example.test"],
    },
  });
  expect(email?.payload.html).toContain("Please help automate reporting.");
  expect(email?.payload.html).toContain("Monday morning");
});

test("shows the direct-email fallback when Resend rejects a Contact Submission", async ({
  page,
}) => {
  await openContact(page);
  await fillContact(page, FAILED_REPLY_TO);
  await submit(page);

  await expect(page.locator("form")).toContainText(
    "Your message couldn't be sent. Please email me directly at",
  );
  await expect(directEmailLink(page)).toHaveAttribute(
    "href",
    "mailto:me@mmartinov.com",
  );
  await expect(
    page.getByRole("button", { name: "Send Message" }),
  ).toBeEnabled();
});

test("turns away a visitor's third Contact Submission within a minute", async ({
  page,
  context,
}) => {
  // Three forms open at once, so their tokens age together and the
  // submissions follow each other within moments
  const ip = randomIp();
  const pages = [page, await context.newPage(), await context.newPage()];
  const names = await Promise.all(
    pages.map(async (form) => {
      await openContact(form, ip);
      return fillContact(form);
    }),
  );
  await page.waitForTimeout(TOKEN_MIN_AGE_MS);
  await waitOutRateLimitBoundary(page);

  for (const accepted of pages.slice(0, 2)) {
    await send(accepted);
    await expect(
      accepted.getByRole("heading", { name: "Message Sent!" }),
    ).toBeVisible();
  }
  const [turnedAway, name] = [pages[2]!, names[2]!];
  await send(turnedAway);

  await expect(turnedAway.locator("form")).toContainText(
    "Too many messages. Please wait a minute and try again.",
  );
  await expect(directEmailLink(turnedAway)).toHaveCount(0);
  expect(
    (await sentEmails()).some((entry) =>
      entry.payload.subject?.toString().includes(name),
    ),
  ).toBe(false);
});

const invalidFields = [
  {
    label: /^Name/,
    value: " ",
    error: "Please enter your name.",
    errorId: "name-error",
  },
  {
    label: /^Email/,
    value: "invalid-email",
    error: "Please enter a valid email address.",
    errorId: "email-error",
  },
] as const;

for (const invalid of invalidFields) {
  test(`shows "${invalid.error}" on the field the server rejects`, async ({
    page,
  }) => {
    await openContact(page);
    const name = await fillContact(page);
    // Exercise server validation rather than the browser's constraint checks.
    await page.locator("form").evaluate((form: HTMLFormElement) => {
      form.noValidate = true;
    });
    const field = page.getByLabel(invalid.label);
    await field.fill(invalid.value);
    await submit(page);

    await expect(page.locator(`#${invalid.errorId}`)).toHaveText(invalid.error);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAttribute("aria-describedby", invalid.errorId);
    await expect(field).toBeFocused();
    await expect(page.locator("form").getByRole("alert")).toHaveCount(0);
    expect(
      (await sentEmails()).some((entry) =>
        entry.payload.subject?.toString().includes(name),
      ),
    ).toBe(false);
  });
}

test("flags an invalid email on leaving the field and clears it once corrected", async ({
  page,
}) => {
  await openContact(page);
  const email = page.getByLabel(/^Email/);
  await email.fill("invalid-email");
  await page.getByLabel("Company").focus();

  await expect(page.locator("#email-error")).toHaveText(
    "Please enter a valid email address.",
  );
  await expect(email).toHaveAttribute("aria-invalid", "true");

  await email.fill("visitor@example.test");

  await expect(page.locator("#email-error")).toHaveCount(0);
  await expect(email).not.toHaveAttribute("aria-invalid");
});

test("accepts a second Contact Submission after the first", async ({
  page,
}) => {
  await openContact(page);
  await fillContact(page);
  await submit(page);
  await page.getByRole("button", { name: "Send another message" }).click();
  const name = await fillContact(page);
  await submit(page);

  await expect(
    page.getByRole("heading", { name: "Message Sent!" }),
  ).toBeVisible();
  expect(
    (await sentEmails()).some((entry) =>
      entry.payload.subject?.toString().includes(name),
    ),
  ).toBe(true);
});

test("rejects a tampered anti-spam token without sending email", async ({
  page,
}) => {
  await openContact(page);
  const name = await fillContact(page);
  await page.locator("#confirm_email").fill("invalid-token");
  await submit(page);

  await expect(page.locator("form")).toContainText("Invalid submission");
  await expect(directEmailLink(page)).toHaveCount(0);
  expect(
    (await sentEmails()).some((entry) =>
      entry.payload.subject?.toString().includes(name),
    ),
  ).toBe(false);
});

test("rejects a filled honeypot without sending email", async ({ page }) => {
  await openContact(page);
  const name = await fillContact(page);
  await page.locator("#website").fill("https://spam.example");
  await submit(page);

  await expect(page.locator("form")).toContainText("Invalid submission");
  expect(
    (await sentEmails()).some((entry) =>
      entry.payload.subject?.toString().includes(name),
    ),
  ).toBe(false);
});

test("shows a retryable error when the Action request cannot reach the server", async ({
  page,
}) => {
  await openContact(page);
  await fillContact(page);
  await page.route("**/_actions/contact*", (route) => route.abort());
  await submit(page);

  await expect(page.locator("form")).toContainText(
    "Something went wrong. Please try again.",
  );
  await expect(directEmailLink(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Send Message" }),
  ).toBeEnabled();
});

test("keeps the contact fallback inert while the server island is unavailable", async ({
  page,
}) => {
  await page.route("**/_server-islands/**", (route) => route.abort());
  await page.goto("/contact");

  await expect(page.locator("[inert]")).toBeVisible();
  await expect(page.locator("#confirm_email")).toHaveValue("");
  await expect(page.getByRole("link", { name: "Book a Call" })).toBeVisible();
});
