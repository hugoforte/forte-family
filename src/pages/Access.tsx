import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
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
import { useNow } from "../design/notices";
import { agentIn } from "../lib/agentLink";
import { userMessage } from "../lib/errors";
import { namesText } from "../lib/sharing";
import { clockText } from "../lib/time";

const DAY_MS = 24 * 60 * 60_000;

const LEVEL_HELP: Record<AccessLevel, string> = {
  off: "nothing",
  see: "read only",
  suggest: "read, and every change waits as a Proposal",
  act: "read and make changes; an Agent's deletes and the other big changes still wait as a Proposal, in Chores and Rewards a Child only marks their own Chores done and spends their own Points, in Food a Child adds and ticks Items but only changes and takes off those they added, in Meetings a Child writes for the agenda and only changes and takes off what they wrote, and starts, leads and writes in a Family Meeting, in Notes a Child only changes and deletes their own, and in Training a Child only logs, changes and deletes their own Workouts and starts, changes and stops their own Program, with every other change a Proposal",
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
  const limitsMet = useQuery(api.access.limitsMet, viewer.role === "parent" ? {} : "skip");
  const now = useNow(JSON.stringify(limitsMet ?? ""));
  const set = useMutation(api.access.set);
  const { state } = useLocation();
  // From the page of the Parent's own Agent: that one is chosen.
  const [selected, setSelected] = useState(() => (agentIn(state) === null ? null : `agent:${agentIn(state)}`));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<Area | null>(null);

  if (viewer.role !== "parent") {
    return (
      <section className="page">
        <p className="lede">Only a Parent sets Access.</p>
      </section>
    );
  }
  if (!rows || rows.length === 0) return null;
  // When the chosen subject is gone (a Member removed), the first is shown.
  const row = rows.find((r) => subjectKey(r.subject) === selected) ?? rows[0];
  // By the days of UTC, as the limits go.
  const today = Math.floor(now / DAY_MS);
  const metToday = new Set(limitsMet?.filter(({ day, from }) => day === today && from <= now).map(({ memberId }) => `agent:${memberId}`));
  const atLimit = rows.filter(({ subject }) => metToday.has(subjectKey(subject))).map(({ label }) => label);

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
    <section className="page page-columns">
      <div className="page-head">
        <h1>Access</h1>
      </div>
      <div className="columns">
        <div className="col">
          {atLimit.length > 0 && (
            <p role="status" className="form-msg">
              {namesText(atLimit)} met the daily limit, and can do something again at {clockText((today + 1) * DAY_MS)}. The app works on for everybody.
            </p>
          )}
          <div className="levels-help">
            {ACCESS_LEVELS.map((level) => (
              <p key={level}>
                <span className="term">{ACCESS_LEVEL_NAMES[level]}</span>: {LEVEL_HELP[level]}
              </p>
            ))}
            <p>
              An Agent never gets more than its Member. Whatever its Access, an Agent&apos;s deleting, assigning a Chore,
              changing a Reward, adding an Event for someone else and messaging a Child beyond a Reminder wait as a
              Proposal. In Meetings an Agent reads nothing, whatever you set here: a Member&apos;s Agent at Act puts
              something on the agenda for everyone to read, and at Suggest it asks a Parent first. The agenda says that
              an Agent did it and not whose, also to you, but where few of you have an Agent the others can tell. The
              Family Agent does nothing there yet. In Notes no Agent reads or changes anything yet, whatever you set
              here.
            </p>
          </div>
          <Link to="/agent" className="text-link">
            Your Agent: what it can do, and how to connect it
          </Link>
          <label className="field">
            <span>Whose Access</span>
            <select value={subjectKey(row.subject)} onChange={(e) => setSelected(e.target.value)} className="select">
              {rows.map((r) => (
                <option key={subjectKey(r.subject)} value={subjectKey(r.subject)}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="col">
          {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
          {!row.editable && <p className="meta">A Parent always has Act in every Area.</p>}
          <ul aria-label={`Access of ${row.label}`} className="list">
            {AREAS.map((area) => (
              <li key={area}>
                <div className="row-main">
                  <label htmlFor={`access-${area}`} className="row-title">
                    {AREA_NAMES[area]}
                  </label>
                  {row.asksAgain?.includes(area) ? (
                    <>
                      <p className="meta-minor">Chosen before Agents had tools for {AREA_NAMES[area]}, so it counts as Off.</p>
                      <button type="button" disabled={saving !== null} onClick={() => void change(area, row.levels[area])} className="btn btn-quiet">
                        Let it have {ACCESS_LEVEL_NAMES[row.levels[area]]} in {AREA_NAMES[area]}
                      </button>
                    </>
                  ) : (
                    row.actsAs &&
                    row.actsAs[area] !== row.levels[area] && <p className="meta-minor">acts as {ACCESS_LEVEL_NAMES[row.actsAs[area]]}</p>
                  )}
                </div>
                <select
                  id={`access-${area}`}
                  value={row.levels[area]}
                  disabled={!row.editable || saving !== null}
                  onChange={(e) => void change(area, e.target.value as AccessLevel)}
                  className="select level-select"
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
        </div>
      </div>
    </section>
  );
}
