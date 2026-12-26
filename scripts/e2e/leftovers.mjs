// @ts-check
// The accounts that a test made for itself (e2e/auth.ts) and could not delete,
// because its run was stopped. A run takes far less than an hour. The address
// holds a random UUID (version 4), which nobody types.
const OWN_ACCOUNT = /^e2e-form-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}@example\.org$/;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Of WorkOS users or invitations, those that are such leftovers.
 * @template {{ email: string, created_at: string }} T
 * @param {T[]} made
 * @param {number} now
 */
export function leftovers(made, now) {
  return made.filter(({ email, created_at: at }) => OWN_ACCOUNT.test(email) && now - Date.parse(at) > HOUR_MS);
}
