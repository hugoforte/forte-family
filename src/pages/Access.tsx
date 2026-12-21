import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import {
  ACCESS_LEVELS,
  ACCESS_LEVEL_NAMES,
  AREAS,
  AREA_NAMES,
  type AccessLevel,
  type Area,
} from "../../convex/lib/accessRules";
import { userMessage } from "../lib/errors";

const LEVEL_HELP: Record<AccessLevel, string> = {
  off: "nothing",
  see: "read only",
  suggest: "read, and every change waits as a Proposal",
  act: "read and make changes; an Agent's deletes and the other big changes still wait as a Proposal, in Chores and Rewards a Child only marks their own Chores done and spends their own Points, and in Training a Child only logs, changes and deletes their own Workouts and starts, changes and stops their own Program, with every other change a Proposal",
};

type Subject = { kind: "member" | "agent"; memberId: string } | { kind: "familyAgent" };

// A row's identity, stable while the list is re-sorted or a name repeats.
function subjectKey(subject: Subject): string {
  return subject.kind === "familyAgent" ? "familyAgent" : `${subject.kind}:${subject.memberId}`;
}

// A Parent sets what each Child, each Member's Agent and the Family Agent may
// do in each Area. One subject at a time, so it fits a phone.
export function Access({ viewer }: { viewer: Doc<"members"> }) {
  const rows = useQuery(api.access.forFamily, viewer.role === "parent" ? {} : "skip");
  const set = useMutation(api.access.set);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<Area | null>(null);

  if (viewer.role !== "parent") {
    return <p className="pt-4 text-stone-600">Only a Parent sets Access.</p>;
  }
  if (!rows || rows.length === 0) return null;
  // When the chosen subject is gone (a Member removed), the first is shown.
  const row = rows.find((r) => subjectKey(r.subject) === selected) ?? rows[0];

  async function change(area: Area, level: AccessLevel) {
    setError(null);
    setSaving(area);
    try {
      await set({ subject: row.subject, area, level });
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Access</h1>
      <div className="space-y-1 text-sm text-stone-600">
        {ACCESS_LEVELS.map((level) => (
          <p key={level}>
            <span className="font-medium text-stone-800">{ACCESS_LEVEL_NAMES[level]}</span>: {LEVEL_HELP[level]}
          </p>
        ))}
        <p>
          An Agent never gets more than its Member. Whatever its Access, an Agent&apos;s deleting, assigning a Chore,
          changing a Reward, adding an Event for someone else and messaging a Child beyond a Reminder wait as a
          Proposal.
        </p>
      </div>
      <label className="block">
        <span className="text-sm font-medium">Whose Access</span>
        <select
          value={subjectKey(row.subject)}
          onChange={(e) => setSelected(e.target.value)}
          className="mt-1 block min-h-11 w-full rounded-md border border-stone-300 bg-white px-3"
        >
          {rows.map((r) => (
            <option key={subjectKey(r.subject)} value={subjectKey(r.subject)}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!row.editable && <p className="text-sm text-stone-600">A Parent always has Act in every Area.</p>}
      <ul aria-label={`Access of ${row.label}`} className="divide-y divide-stone-200 rounded-lg bg-white">
        {AREAS.map((area) => (
          <li key={area} className="flex items-center justify-between gap-3 px-4 py-2">
            <div className="min-w-0">
              <label htmlFor={`access-${area}`} className="font-medium">
                {AREA_NAMES[area]}
              </label>
              {row.actsAs && row.actsAs[area] !== row.levels[area] && (
                <p className="text-sm text-stone-500">acts as {ACCESS_LEVEL_NAMES[row.actsAs[area]]}</p>
              )}
            </div>
            <select
              id={`access-${area}`}
              value={row.levels[area]}
              disabled={!row.editable || saving !== null}
              onChange={(e) => void change(area, e.target.value as AccessLevel)}
              className="min-h-11 rounded-md border border-stone-300 bg-white px-2 disabled:opacity-60"
            >
              {ACCESS_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {ACCESS_LEVEL_NAMES[level]}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}
