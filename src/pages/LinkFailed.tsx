import { useAuth } from "@workos-inc/authkit-react";

// Checking who this sign-in belongs to failed, for instance while WorkOS was
// unreachable. Nothing is decided, so the Member can simply try again.
export function LinkFailed({ onRetry }: { onRetry: () => void }) {
  const { signOut } = useAuth();
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-6">
      <h1 className="text-2xl font-semibold">We couldn't check your sign-in</h1>
      <p className="text-stone-600">Something went wrong on our side. Try again in a moment.</p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-12 rounded-lg bg-brand-700 px-4 text-base font-medium text-white"
      >
        Try again
      </button>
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
