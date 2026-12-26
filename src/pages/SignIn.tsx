import { useAuth } from "@workos-inc/authkit-react";
import { endOldSession, mustSignInAnew, useEndOldSession } from "../lib/endedSession";
import { goTo } from "../lib/goTo";
import { lastSignOut } from "../lib/signedOut";

// Nothing in ForteFamily is public: anyone without a session sees this, on
// any path, and returns to that path after signing in.
export function SignIn() {
  const { getSignInUrl } = useAuth();
  useEndOldSession();
  const returnTo = window.location.pathname === "/callback" ? "/" : window.location.pathname;
  async function signIn() {
    await endOldSession();
    const anew = mustSignInAnew();
    const url = new URL(await getSignInUrl({ state: { returnTo, askedAnewAfter: anew ? lastSignOut() : undefined } }));
    // AuthKit then asks for a sign-in, also when it still knows this browser.
    if (anew) url.searchParams.set("max_age", "0");
    goTo(url.href);
  }
  return (
    <main className="bare-main gap-6">
      <img src="/icon.svg" alt="" width="84" height="84" className="signin-logo" />
      <h1 className="signin-title">ForteFamily</h1>
      <p className="lede">Sign in to see your Family.</p>
      <button type="button" onClick={() => void signIn()} className="btn btn-primary btn-lg">
        Sign in
      </button>
    </main>
  );
}
