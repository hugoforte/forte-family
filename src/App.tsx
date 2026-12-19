import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { AppShell } from "./design/AppShell";
import { Loading } from "./design/Loading";
import { SignIn } from "./pages/SignIn";
import { NotAMember } from "./pages/NotAMember";
import { LinkFailed } from "./pages/LinkFailed";
import { Home } from "./pages/Home";
import { Family } from "./pages/Family";
import { Activity } from "./pages/Activity";
import { NotFound } from "./pages/NotFound";

export default function App() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (isLoading) return <Loading />;
  if (!isAuthenticated) return <SignIn />;
  return <MemberGate />;
}

// Shows the app to a sign-in linked to its Member. A sign-in not linked yet
// is linked once (which asks WorkOS for its verified email address), and
// shows the not-a-Member screen when it matches no Member. A Member already
// linked never waits on WorkOS.
type LinkState = "idle" | "linking" | "linked" | "noMember" | "failed";

function MemberGate() {
  const link = useAction(api.members.linkCurrentMember);
  const viewer = useQuery(api.members.viewer, {});
  const [linkState, setLinkState] = useState<LinkState>("idle");

  useEffect(() => {
    if (viewer !== null || linkState !== "idle") return;
    setLinkState("linking");
    link({})
      .then((memberId) => setLinkState(memberId === null ? "noMember" : "linked"))
      .catch((e: unknown) => {
        console.error("Linking this sign-in to its Member failed", e);
        setLinkState("failed");
      });
  }, [viewer, linkState, link]);

  if (viewer === undefined) return <Loading />;
  if (viewer === null) {
    if (linkState === "failed") return <LinkFailed onRetry={() => setLinkState("idle")} />;
    // "linked" waits for the viewer query to catch up with the new link.
    if (linkState !== "noMember") return <Loading />;
    return <NotAMember />;
  }

  return (
    <AppShell viewer={viewer}>
      <Routes>
        <Route path="/" element={<Home viewer={viewer} />} />
        <Route path="/family" element={<Family viewer={viewer} />} />
        <Route path="/activity" element={<Activity viewer={viewer} />} />
        <Route path="/callback" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AppShell>
  );
}
