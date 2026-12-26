import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

// Puts each test that was skipped, and why, on the run's page in GitHub, where
// Playwright's own reporter for GitHub says nothing of it: a green run that
// left something untested should say so.
export default class Skips implements Reporter {
  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status !== "skipped") return;
    const why = result.annotations.find(({ type }) => type === "skip")?.description ?? "skipped, with no reason given";
    console.log(`::warning title=${test.title.replace(/[,:]/g, "")}::${why}`);
  }
}
