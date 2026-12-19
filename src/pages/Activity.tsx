import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { describeActivity } from "../lib/activity";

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
  return (
    <section className="space-y-4 pt-4">
      <h1 className="text-2xl font-semibold">Activity</h1>
      <ol aria-label="Activity" className="divide-y divide-stone-200 rounded-lg bg-white">
        {entries?.map((e) => (
          <li key={e._id} className="px-4 py-3">
            <p>{describeActivity(e)}</p>
            <time dateTime={new Date(e.at).toISOString()} className="text-sm text-stone-500">
              {new Date(e.at).toLocaleString()}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}
