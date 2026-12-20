import { useAuth } from "@workos-inc/authkit-react";

// Shown to a sign-in that is linked to no Member: either its email address is
// no Member's, or it is a Member's that is linked to another sign-in.
export function NotAMember({ reason }: { reason: "notMember" | "linkedToAnotherSignIn" }) {
  const { user, signOut } = useAuth();
  const signedInAs = user?.email ? `You signed in as ${user.email}. ` : "";
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-6">
      {reason === "linkedToAnotherSignIn" ? (
        <>
          <h1 className="text-2xl font-semibold">Your sign-in needs a reset</h1>
          <p className="text-stone-600">
            {signedInAs}This email address belongs to a Member, but it is linked to another sign-in. Ask a Parent to
            reset your sign-in on the Family page, then sign in again.
          </p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold">You're not a Member of this Family</h1>
          <p className="text-stone-600">
            {signedInAs}Ask a Parent to add you with this email address, then sign in again.
          </p>
        </>
      )}
      <button
        type="button"
        onClick={() => signOut()}
        className="min-h-12 rounded-lg border border-stone-300 px-4 text-base font-medium"
      >
        Sign out
      </button>
    </main>
  );
}
