// @ts-check
// The only words that a run through AuthKit's pages may say about itself:
// e2e/sign-in-page.spec.ts notes them, and sign-in-page.mjs prints them.

/** How far a run came. */
export const REACHED = /** @type {const} */ ({
  app: "the app's Sign in button",
  authkit: "AuthKit",
  back: "the app again, let in by AuthKit",
});

/** Why a run says nothing about the app. */
export const NOT_JUDGED = /** @type {const} */ ({
  notOpen: "AuthKit's page did not open, or asked for no email address",
  noPassword: "AuthKit asked for no password after the email address: a check for humans, or new words on its page",
  notLetIn: "AuthKit did not let the test account in, or did not send it back",
  notTraded: "WorkOS had no time for the app's code, or an error of its own",
});
