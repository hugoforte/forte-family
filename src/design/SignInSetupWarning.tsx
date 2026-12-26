import { useQuery } from "convex/react";
import { Link } from "react-router-dom";
import { api } from "../../convex/_generated/api";
import { signInSetupProblem } from "../lib/signInSetup";
import { ShowNothingOnError } from "./notices";

function Warning() {
  const names = (useQuery(api.members.list, {}) ?? []).filter((m) => signInSetupProblem(m) !== null).map((m) => m.name);
  if (names.length === 0) return null;
  return (
    <p role="alert" className="notice">
      The sign-in of {new Intl.ListFormat("en").format(names)} is not set up yet.{" "}
      {/* 44px to tap; padding on text leaves its line as high as the others. */}
      <Link to="/family" className="py-3.5">
        See the Family page
      </Link>
    </p>
  );
}

// Shown to Parents on every page while setting up a Member's sign-in has
// failed, so it is seen after they left the page they added the Member on.
export function SignInSetupWarning() {
  return (
    <ShowNothingOnError what="sign-in warning">
      <Warning />
    </ShowNothingOnError>
  );
}
