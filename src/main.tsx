import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";

import App from "./App";
import "./index.css";

const convexUrl = import.meta.env.VITE_CONVEX_URL;
const workosClientId = import.meta.env.VITE_WORKOS_CLIENT_ID;
if (!convexUrl) throw new Error("Missing VITE_CONVEX_URL");
if (!workosClientId) throw new Error("Missing VITE_WORKOS_CLIENT_ID");

const convex = new ConvexReactClient(convexUrl);

// devMode keeps the session's refresh token in localStorage. Without a custom
// WorkOS auth domain the session cookie is not available, so without it a
// reload on any host but localhost would sign the Member out.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthKitProvider
      clientId={workosClientId}
      redirectUri={`${window.location.origin}/callback`}
      devMode
      onRedirectCallback={({ state }) => {
        const returnTo = typeof state?.returnTo === "string" ? state.returnTo : "/";
        window.history.replaceState({}, "", returnTo);
      }}
    >
      <ConvexProviderWithAuthKit client={convex} useAuth={useAuth}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  </StrictMode>,
);
