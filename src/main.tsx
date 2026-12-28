import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";

import App from "./App";
import { MemberSession } from "./MemberSession";
import { useSession } from "./lib/endedSession";
import { logCaught } from "./lib/errors";
import { ofThisPage } from "./lib/pageClient";
import "./index.css";

const convexUrl = import.meta.env.VITE_CONVEX_URL;
const workosClientId = import.meta.env.VITE_WORKOS_CLIENT_ID;
if (!convexUrl) throw new Error("Missing VITE_CONVEX_URL");
if (!workosClientId) throw new Error("Missing VITE_WORKOS_CLIENT_ID");

const convex = ofThisPage(new ConvexReactClient(convexUrl));

createRoot(document.getElementById("root")!, { onCaughtError: import.meta.env.DEV ? undefined : logCaught }).render(
  <StrictMode>
    <MemberSession clientId={workosClientId}>
      <ConvexProviderWithAuthKit client={convex} useAuth={useSession}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ConvexProviderWithAuthKit>
    </MemberSession>
  </StrictMode>,
);
