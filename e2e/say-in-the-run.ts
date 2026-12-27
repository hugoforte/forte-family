import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

// Playwright's reporter for GitHub shows a failure in the run and nothing else. A test
// that has more to say there adds an annotation of the type "notice" or "warning", in
// words of its own: the runs of a public repository are open to anyone.
const escaped = (text: string) => text.replace(/[%\r\n]/g, encodeURIComponent);
const escapedTitle = (text: string) => escaped(text).replace(/[:,]/g, encodeURIComponent);

export default class SayInTheRun implements Reporter {
  printsToStdio() {
    return false;
  }
  onTestEnd({ title }: TestCase, { annotations }: TestResult) {
    for (const { type, description = "" } of annotations) {
      if (type === "notice" || type === "warning") console.log(`\n::${type} title=${escapedTitle(title)}::${escaped(description)}`);
    }
  }
}
