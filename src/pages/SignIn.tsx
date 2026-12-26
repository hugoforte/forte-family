import { useAuth } from "@workos-inc/authkit-react";

// Nothing in ForteFamily is public: anyone without a session sees this, on
// any path, and returns to that path after signing in.
export function SignIn() {
  const { signIn } = useAuth();
  const returnTo = window.location.pathname === "/callback" ? "/" : window.location.pathname;
  return (
    <main className="bare-main gap-6">
      <img src="/icon.svg" alt="" width="84" height="84" className="signin-logo" />
      <h1 className="signin-title">ForteFamily</h1>
      <p className="lede">Sign in to see your Family.</p>
      <button type="button" onClick={() => signIn({ state: { returnTo } })} className="btn btn-primary btn-lg">
        Sign in
      </button>
    </main>
  );
}
