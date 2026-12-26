import type { ReactNode } from "react";
import { AuthKitProvider } from "@workos-inc/authkit-react";
import { onSession, onSignedIn } from "./lib/endedSession";
import { safeReturnTo } from "./lib/returnTo";

// The session of whoever signed in on this device, from AuthKit. Read it with
// useSession, which knows the ones that ended.
//
// devMode keeps the session's refresh token in localStorage. Without a custom
// WorkOS auth domain the session cookie is not available, so without it a
// reload on any host but localhost would sign the Member out.
export function MemberSession({ clientId, children }: { clientId: string; children: ReactNode }) {
  return (
    <AuthKitProvider
      clientId={clientId}
      redirectUri={`${window.location.origin}/callback`}
      devMode
      onRefresh={({ accessToken }) => onSession(accessToken)}
      onRedirectCallback={({ state }) => {
        onSignedIn(state?.askedAnewAfter);
        // The router is already mounted at /callback and does not see
        // replaceState; the popstate event makes it read the new location.
        window.history.replaceState({}, "", safeReturnTo(state?.returnTo));
        window.dispatchEvent(new PopStateEvent("popstate"));
      }}
    >
      {children}
    </AuthKitProvider>
  );
}
