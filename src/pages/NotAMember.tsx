import { useAuth } from "@workos-inc/authkit-react";
import { signOutHere } from "../lib/endedSession";

// Shown to a sign-in that is linked to no Member: either its email address is
// no Member's, or it is a Member's that is linked to another sign-in.
export function NotAMember({ reason }: { reason: "notMember" | "linkedToAnotherSignIn" }) {
  const { user, signOut } = useAuth();
  const signedInAs = user?.email ? `You signed in as ${user.email}. ` : "";
  return (
    <main className="bare-main">
      {reason === "linkedToAnotherSignIn" ? (
        <>
          <h1>Your sign-in needs a reset</h1>
          <p className="lede">
            {signedInAs}This email address belongs to a Member, but it is linked to another sign-in. Ask a Parent to
            reset your sign-in on the Family page, then sign in again.
          </p>
        </>
      ) : (
        <>
          <h1>You're not a Member of this Family</h1>
          <p className="lede">
            {signedInAs}Ask a Parent to add you with this email address, then sign in again.
          </p>
        </>
      )}
      <button type="button" onClick={() => signOutHere(signOut)} className="btn btn-secondary btn-lg">
        Sign out
      </button>
    </main>
  );
}
