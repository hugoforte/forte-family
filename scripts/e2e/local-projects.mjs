// @ts-check
/**
 * The projects of playwright.config.ts that local.mjs runs when no --project is given,
 * as the twin does. Not sign-out: it goes through AuthKit's pages many times, and old
 * data of the Family changes nothing in it. The job e2e-members names it.
 */
export const PROJECTS = ["guest", "parent", "child", "family", "phone-small", "phone-large"];
