// @ts-check
// The only words that a run through AuthKit's pages may say about itself:
// e2e/sign-in-page.spec.ts notes them, and sign-in-page.mjs prints them.

/** How far a run came. */
export const REACHED = /** @type {const} */ ({
  app: "the app's Sign in button",
  authkit: "AuthKit",
  back: "the app again, let in by AuthKit",
});

/** The title of the warning when AuthKit is at fault, by which twin-lib.mjs counts them. */
export const AUTHKIT_NOT_TESTED = "AuthKit's pages were not tested";

/** Why a run says nothing about the app. */
export const NOT_JUDGED = /** @type {const} */ ({
  notOpen: "AuthKit's page did not open, or asked for no email address",
  noPassword: "AuthKit asked for no password after the email address: a check for humans, or new words on its page",
  notLetIn: "AuthKit did not let the test account in, or did not send it back",
  notTraded: "WorkOS had no time for the app's code, or an error of its own",
});

/** @typedef {{ type: string, description?: string }} Note */
/** @typedef {{ status: string, annotations?: Note[] }} Result */

/**
 * The words for a note of the test, and none for anything else it may hold.
 * @param {Record<string, string>} words
 * @param {Result} result
 * @param {string} type
 */
function said(words, result, type) {
  const note = result.annotations?.filter((one) => one.type === type).at(-1)?.description;
  return note !== undefined && Object.hasOwn(words, note) ? words[note] : undefined;
}

/**
 * What came of a run, from Playwright's exit code and the result of each try. Only
 * a reason of NOT_JUDGED is no failure: whatever else goes wrong is one.
 * @param {number | null} code
 * @param {Result[]} results
 * @returns {{ kind: "in" | "notJudged" | "failed", text: string }}
 */
export function verdictOn(code, results) {
  // AuthKit's fault at the second try does not take back what the first one found.
  const last = results.filter(({ status }) => status !== "skipped").at(-1) ?? results.at(-1);
  if (last && last.status !== "passed" && last.status !== "skipped") {
    return { kind: "failed", text: `the app did not take the Parent in. It came as far as: ${said(REACHED, last, "reached") ?? "nowhere"}` };
  }
  if (code === 0 && last?.status === "passed") return { kind: "in", text: `signed in${results.length > 1 ? ", at the second try" : ""}` };
  const why = last && said(NOT_JUDGED, last, "notJudged");
  if (code === 0 && why) return { kind: "notJudged", text: why };
  return { kind: "failed", text: "Playwright ended without a result that counts" };
}
