import { useAuth } from "@workos-inc/authkit-react";
import { signOutHere } from "../lib/endedSession";

// Checking who this sign-in belongs to failed, for instance while WorkOS was
// unreachable. Nothing is decided, so the Member can simply try again.
export function LinkFailed({ onRetry }: { onRetry: () => void }) {
  const { signOut } = useAuth();
  return (
    <main className="bare-main">
      <h1>We couldn't check your sign-in</h1>
      <p className="lede">Something went wrong on our side. Try again in a moment.</p>
      <button type="button" onClick={onRetry} className="btn btn-primary btn-lg">
        Try again
      </button>
      <button type="button" onClick={() => signOutHere(signOut)} className="btn btn-secondary btn-lg">
        Sign out
      </button>
    </main>
  );
}
