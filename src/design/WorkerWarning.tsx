import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { workerWarning } from "../lib/worker";
import { ShowNothingOnError, useNow } from "./notices";

function Warning() {
  const warning = workerWarning(useQuery(api.aiWork.status, {}), useNow());
  if (!warning) return null;
  const pieces = warning.waiting === 1 ? "1 piece of AI Work is waiting" : `${warning.waiting} pieces of AI Work are waiting`;
  return (
    <p role="alert" className="mx-4 mb-2 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">
      {warning.since === null
        ? `${pieces}, and no Worker has ever asked for any.`
        : `${pieces}: the Worker was last seen ${new Date(warning.since).toLocaleString()}.`}{" "}
      Tell whoever looks after the Family&apos;s Worker.
    </p>
  );
}

// Shown to Parents on every page while AI Work waits for a Worker that is off
// (ADR-0006: the rest of the app keeps working).
export function WorkerWarning() {
  return (
    <ShowNothingOnError what="Worker warning">
      <Warning />
    </ShowNothingOnError>
  );
}
