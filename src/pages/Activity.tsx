import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { describeActivity } from "../lib/activity";
import { userMessage } from "../lib/errors";

export function Activity({ viewer }: { viewer: Doc<"members"> }) {
  if (viewer.role !== "parent") {
    return (
      <section className="page">
        <div className="page-head">
          <h1>Activity</h1>
          <p className="lede">Only Parents see the Family's Activity.</p>
        </div>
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
    <section className="page gap-4">
      <div className="page-head">
        <h1>Activity</h1>
      </div>
      {message && <p role="status" className="form-msg status-msg">{message}</p>}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <ol aria-label="Activity" className="list">
        {entries?.map((e) => (
          <li key={e._id} className="stack gap-2">
            <div>
              <p>{describeActivity(e)}</p>
              <time dateTime={new Date(e.at).toISOString()} className="meta-minor">
                {new Date(e.at).toLocaleString()}
              </time>
            </div>
            {e.canPutBack && (
              <button type="button" disabled={busy !== null} className="btn btn-secondary self-start" onClick={() => void undo(e._id, describeActivity(e))}>
                Put back
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
