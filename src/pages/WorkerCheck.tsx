import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { ShowNothingOnError } from "../design/notices";
import { userMessage } from "../lib/errors";

type Check = NonNullable<FunctionReturnType<typeof api.aiWork.status>["lastCheck"]>;

function describeCheck(check: Check): string {
  const at = new Date(check.at).toLocaleString();
  switch (check.status) {
    case "waiting":
      return "Waiting for the Worker to take the check.";
    case "running":
      return "The Worker is running the check.";
    case "done":
      return check.result
        ? `${at}: ${check.result.model} answered “${check.result.reply}” in ${check.result.ms} ms.`
        : `${at}: the Worker finished the check.`;
    case "failed":
      return `${at}: the check failed: ${check.error ?? "no reason given"}`;
  }
}

function Check() {
  const status = useQuery(api.aiWork.status, {});
  const check = useMutation(api.aiWork.checkWorker);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setError(null);
    try {
      await check({});
    } catch (err) {
      setError(userMessage(err));
    }
  }

  if (status && !status.workerSetUp) {
    return (
      <div className="space-y-2 rounded-lg bg-white p-4">
        <h2 className="text-lg font-semibold">The Worker</h2>
        <p className="text-sm text-stone-600">No Worker is set up for this Family yet. docs/guides/worker.md says how.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg bg-white p-4">
      <h2 className="text-lg font-semibold">The Worker</h2>
      <p aria-live="polite" className="text-sm text-stone-600">
        {status === undefined
          ? "…"
          : status.lastCheck
            ? describeCheck(status.lastCheck)
            : "The Worker has not been checked yet."}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void run()}
        className="min-h-11 w-full rounded-lg border border-stone-300 px-4 font-medium"
      >
        Check the Worker
      </button>
    </div>
  );
}

// For Parents on the Family page: whether the Worker runs and reaches its
// model, by queuing a small piece of AI Work and showing how it went.
export function WorkerCheck() {
  return (
    <ShowNothingOnError what="Worker check">
      <Check />
    </ShowNothingOnError>
  );
}
