import { expect, test } from "@playwright/test";
import path from "path";

test.describe("FreightCheck E2E", () => {
  test("Complete Audit Flow", async ({ page }) => {
    // Mock the backend API responses
    await page.route("**/upload", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({
          session_id: "mock-session-123",
          message: "Uploaded successfully",
          documents_received: ["bol", "invoice", "packing_list"],
          raw_text_lengths: { bol: 100, invoice: 100, packing_list: 100 },
        }),
      });
    });

    await page.route("**/audit", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({
          session_id: "mock-session-123",
          status: "processing",
          message: "Audit started",
          created_at: new Date().toISOString(),
        }),
      });
    });

    await page.route("**/sessions/mock-session-123", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({
          session_id: "mock-session-123",
          status: "complete",
          created_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
          error_message: null,
          extracted_fields: { bol: {}, invoice: {}, packing_list: {} },
          extraction_confidence: { bol: {}, invoice: {}, packing_list: {} },
          exceptions: [
            {
              exception_id: "ex-1",
              severity: "critical",
              field: "weight",
              description: "Weight mismatch",
              evidence: { doc_a: "bol", val_a: 100, doc_b: "invoice", val_b: 200 },
            }
          ],
          report: {
            critical_count: 1,
            warning_count: 0,
            info_count: 0,
            passed_count: 10,
            summary: "Audit completed with 1 critical finding.",
            tokens_used: 1000,
            elapsed_ms: 2000,
          },
          tool_calls: [],
          planner_decisions: [],
          iteration_count: 1,
          needs_human_review: false,
          review_reasons: [],
        }),
      });
    });

    // Navigate to the upload page
    await page.goto("/");

    // Ensure the run button is disabled initially
    const runAuditBtn = page.getByRole("button", { name: /RUN AUDIT/i });
    await expect(runAuditBtn).toBeDisabled();

    // The inputs are hidden inside the drop zones
    const fileInputs = await page.locator('input[type="file"]').all();
    expect(fileInputs.length).toBe(3);

    // Paths to fixtures
    const fixturesDir = path.resolve(process.cwd(), "../backend/tests/fixtures/pdfs");
    const bolPath = path.join(fixturesDir, "bol.pdf");
    const invoicePath = path.join(fixturesDir, "invoice.pdf");
    const packingPath = path.join(fixturesDir, "packing_list.pdf");

    // Upload files
    await fileInputs[0].setInputFiles(bolPath);
    await fileInputs[1].setInputFiles(invoicePath);
    await fileInputs[2].setInputFiles(packingPath);

    // Ensure the button is enabled
    await expect(runAuditBtn).not.toBeDisabled();

    // Start the audit
    await runAuditBtn.click();

    // Verify navigation to the session page
    await page.waitForURL(/\/sessions\/mock-session-123/);

    await expect(
      page.getByText("SESSION REPORT").or(page.getByText("SESSION FAILED")),
    ).toBeVisible({ timeout: 60000 });

    // If it succeeded, check for tabs
    if (await page.getByText("SESSION REPORT").isVisible()) {
      await expect(page.getByRole("button", { name: "FINDINGS" })).toBeVisible();
      await expect(page.getByRole("button", { name: "DOCUMENTS" })).toBeVisible();
      await expect(page.getByRole("button", { name: "TRAJECTORY" })).toBeVisible();
      await expect(page.getByText("Weight mismatch")).toBeVisible();
    }
  });
});
