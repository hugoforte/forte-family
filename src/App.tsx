import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { AppShell } from "./design/AppShell";
import { Loading } from "./design/Loading";
import { SignIn } from "./pages/SignIn";
import { NotAMember } from "./pages/NotAMember";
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

// Links this sign-in to its Member once, then shows the app, or the
// not-a-Member screen when the sign-in matches no Member.
function MemberGate() {
  const link = useAction(api.members.linkCurrentMember);
  const [linkState, setLinkState] = useState<"linking" | "done" | Error>("linking");
  const viewer = useQuery(api.members.viewer, linkState === "done" ? {} : "skip");

  useEffect(() => {
    let cancelled = false;
    link({})
      .then(() => !cancelled && setLinkState("done"))
      .catch((e: unknown) => !cancelled && setLinkState(e instanceof Error ? e : new Error(String(e))));
    return () => {
      cancelled = true;
    };
  }, [link]);

  if (linkState instanceof Error) throw linkState;
  if (linkState === "linking" || viewer === undefined) return <Loading />;
  if (viewer === null) return <NotAMember />;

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
