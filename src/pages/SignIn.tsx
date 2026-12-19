import { useAuth } from "@workos-inc/authkit-react";

// Nothing in ForteFamily is public: anyone without a session sees this, on
// any path, and returns to that path after signing in.
export function SignIn() {
  const { signIn } = useAuth();
  const returnTo = window.location.pathname === "/callback" ? "/" : window.location.pathname;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6">
      <h1 className="text-3xl font-semibold text-brand-800">ForteFamily</h1>
      <p className="text-stone-600">Sign in to see your Family.</p>
      <button
        type="button"
        onClick={() => signIn({ state: { returnTo } })}
        className="min-h-12 rounded-lg bg-brand-700 px-4 text-base font-medium text-white"
      >
        Sign in
      </button>
    </main>
  );
}
