import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { secondary } from "../design/choresUi";
import { describeActivity } from "../lib/activity";
import { userMessage } from "../lib/errors";

export function Activity({ viewer }: { viewer: Doc<"members"> }) {
  if (viewer.role !== "parent") {
    return (
      <section className="pt-4">
        <h1 className="text-2xl font-semibold">Activity</h1>
        <p className="mt-2 text-stone-600">Only Parents see the Family's Activity.</p>
      </section>
    );
  }
  return <ActivityList />;
}

function ActivityList() {
  const entries = useQuery(api.activity.recent, {});
  const putBack = useMutation(api.activity.putBack);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<Id<"activity"> | null>(null);

  async function undo(activityId: Id<"activity">, description: string) {
    // Putting back is itself a change, kept by nothing, so it is asked first.
    if (!window.confirm(`Put it back as it was before the Agent's first edit? The latest: ${description}`)) return;
    setError(null);
    setMessage(null);
    setBusy(activityId);
    try {
      await putBack({ activityId });
      setMessage("Put back as it was before the Agent's first edit.");
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-4 pt-4">
      <h1 className="text-2xl font-semibold">Activity</h1>
      {message && <p role="status" className="text-sm text-brand-700">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <ol aria-label="Activity" className="divide-y divide-stone-200 rounded-lg bg-white">
        {entries?.map((e) => (
          <li key={e._id} className="space-y-2 px-4 py-3">
            <div>
              <p>{describeActivity(e)}</p>
              <time dateTime={new Date(e.at).toISOString()} className="text-sm text-stone-500">
                {new Date(e.at).toLocaleString()}
              </time>
            </div>
            {e.canPutBack && (
              <button type="button" disabled={busy !== null} className={secondary} onClick={() => void undo(e._id, describeActivity(e))}>
                Put back
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
