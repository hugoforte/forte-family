import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

type Member = FunctionReturnType<typeof api.members.list>[number];

// What a Parent is told, in full, when setting up a Member's sign-in failed;
// null when there is nothing to tell. One who has signed in needs no set-up.
export function signInSetupProblem(m: Pick<Member, "name" | "signedIn" | "signInSetup">): string | null {
  if (m.signedIn || m.signInSetup?.status !== "failed") return null;
  switch (m.signInSetup.reason) {
    case "unavailable":
      return `${m.name} is in the Family, but the sign-in service did not work, so they may not be able to sign in yet. Tap Set up sign-in to try again. There is no need to add them again.`;
    case "addressRefused":
      return `${m.name} is in the Family, but the sign-in service refused their email address, so they may not be able to sign in. If the address is wrong, remove ${m.name} and add them again with the right one.`;
    case "keyRefused":
      return `${m.name} is in the Family, but the sign-in service refused the app itself, so they may not be able to sign in yet. Tell whoever looks after the Family's app, then tap Set up sign-in to try again.`;
  }
}

// How a try that has not failed stands, in a few words; empty when there is none.
export function signInSetupProgress(m: Pick<Member, "signInSetup">): string {
  switch (m.signInSetup?.status) {
    case "running":
      return "Setting up their sign-in…";
    case "done":
      return "Their sign-in is set up.";
    default:
      return "";
  }
}

// Whether a Parent is offered to set up a Member's sign-in: after it failed,
// or when the app never tried, as for a Member added before it did.
export function offersSignInSetup(m: Pick<Member, "signedIn" | "signInSetup">): boolean {
  return m.signedIn === false && (m.signInSetup === undefined || m.signInSetup.status === "failed");
}
