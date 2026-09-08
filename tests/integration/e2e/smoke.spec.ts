/**
 * E2E smoke — Phase 4 admin journey (spec/roadmap.md, Phase 4 gate).
 *
 * Prerequisites (the server is started by a human, never by this test):
 *   pnpm prisma migrate deploy && pnpm prisma db seed
 *   pnpm dev                       # http://localhost:3100
 *   pnpm playwright test           # uses playwright.config.ts at the repo root
 *
 * Journey: login → create a job with a screening form URL → upload the fixture
 * resume through the UI → candidate lands at "New" with an empty Email Log →
 * "Send screening email" → stage badge "Screening Sent" + Email Log
 * "Screening email · Sent" (or, when SMTP is not configured in Settings, the
 * action is blocked with the visible SMTP reason) → two feedbacks (3 and 4)
 * → "Average rating 3.5 / 4" → /apply/... is gone (404).
 */
import { test, expect, type Page } from "@playwright/test";
import path from "path";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "change-me";
const FIXTURE_RESUME = path.resolve(
  __dirname,
  "../../unit/extract/fixtures/sample-resume.pdf"
);
const SMTP_REASON = "SMTP is not configured (Settings)";

async function login(page: Page) {
  await page.goto("/login");
  await expect(page.locator("h1")).toBeVisible();
  await page.locator("#password").fill(ADMIN_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 15_000 });
}

test.describe.configure({ mode: "serial" });

test.describe("Smoke: Phase 4 admin journey", () => {
  const stamp = Date.now();
  const jobTitle = `E2E AI Engineer ${stamp}`;
  const candidateEmail = `e2e.jane.${stamp}@example.com`;
  let jobId = "";
  let applicationUrl = "";

  test("login page renders and accepts the admin password", async ({ page }) => {
    await login(page);
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("create a job with a screening form URL", async ({ page }) => {
    await login(page);
    await page.goto("/jobs/new");
    await page.locator("#title").fill(jobTitle);
    await page
      .locator("#description")
      .fill("Build LLM-backed products. Python, TypeScript, PyTorch, LangChain.");
    await page.locator("#screeningFormUrl").fill(`https://forms.gle/e2e-${stamp}`);
    await page.locator('button[type="submit"]', { hasText: "Create Job" }).click();

    await page.waitForURL(/\/jobs\/[^/]+$/, { timeout: 15_000 });
    jobId = page.url().split("/jobs/")[1];
    expect(jobId).toBeTruthy();
    await expect(page.locator("h1")).toContainText(jobTitle);
    // Process card: the "cannot send" warning is gone once a form URL is set.
    await expect(page.getByText("Screening emails cannot be sent until a form URL is set.")).toHaveCount(0);
  });

  test("upload the fixture resume → candidate is New, Email Log is empty", async ({ page }) => {
    await login(page);
    await page.goto("/candidates");
    await page.getByRole("button", { name: "Add Candidate" }).click();

    await page.locator("#jobId").selectOption({ label: jobTitle });
    await page.locator('input[type="file"]').setInputFiles(FIXTURE_RESUME);
    await page.locator("#firstName").fill("Jane");
    await page.locator("#lastName").fill("Smith");
    await page.locator("#email").fill(candidateEmail);
    await page.locator('button[type="submit"]').last().click();

    // Ingest runs text extraction + a real LLM parse; allow generous time.
    await page.waitForURL(/\/candidates\/[^/]+$/, { timeout: 90_000 });
    await expect(page.getByText("Jane Smith").first()).toBeVisible();

    const viewApp = page.getByRole("link", { name: "View Full Application" }).first();
    await expect(viewApp).toBeVisible();
    await viewApp.click();
    await page.waitForURL(/\/applications\/[^/]+$/, { timeout: 15_000 });
    applicationUrl = page.url();

    // Stage badge "New" and an empty Email Log (no auto-email on create).
    await expect(page.getByText("New", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Email Log")).toBeVisible();
    await expect(page.getByText("No emails sent yet. Use the Email actions card to send one.")).toBeVisible();
  });

  test("Send screening email → Screening Sent + Email Log, or the SMTP reason when unconfigured", async ({ page }) => {
    await login(page);
    await page.goto(applicationUrl);

    const sendButton = page.getByRole("button", { name: "Send screening email" });
    await expect(sendButton).toBeVisible();

    if (await sendButton.isDisabled()) {
      // SMTP not configured in Settings: the action is blocked and says why.
      await expect(sendButton).toHaveAttribute("title", SMTP_REASON);
      await expect(page.getByText("New", { exact: true }).first()).toBeVisible();
      await expect(page.getByText("No emails sent yet. Use the Email actions card to send one.")).toBeVisible();
      return;
    }

    await sendButton.click();
    await expect(page.getByText("Screening email sent")).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(page.getByText("Screening Sent", { exact: true }).first()).toBeVisible();

    // Email Log shows "Screening email · Sent" (type label + SENT status badge).
    const logCard = page.locator("div", { has: page.getByText("Email Log") }).last();
    await expect(logCard.getByText("Screening email", { exact: true })).toBeVisible();
    await expect(logCard.getByText("SENT", { exact: true })).toBeVisible();
  });

  test("two feedbacks (3 and 4) → Average rating 3.5 / 4", async ({ page }) => {
    await login(page);
    await page.goto(applicationUrl);

    for (const [interviewer, rating] of [
      ["Sai", "3"],
      ["Priya", "4"],
    ] as const) {
      await page.getByRole("button", { name: "+ Add feedback" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.locator("#fb-interviewer").fill(interviewer);
      await dialog.locator(`input[name="fb-rating"][value="${rating}"]`).check();
      await dialog.locator("#fb-notes").fill(`E2E feedback from ${interviewer}: rating ${rating}.`);
      await dialog.getByRole("button", { name: "Save feedback" }).click();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
    }

    await expect(page.getByText("Average rating 3.5 / 4")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("2 interviewers")).toBeVisible();
  });

  test("the removed public /apply/... route returns 404", async ({ page }) => {
    const res = await page.goto("/apply/anything");
    expect(res?.status()).toBe(404);
  });
});
