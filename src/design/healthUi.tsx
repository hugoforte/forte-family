import { Fragment, useEffect, useMemo } from "react";
import { Link, NavLink } from "react-router-dom";
import { useConvexConnectionState, useQueries, useQuery, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { BASELINE_DAYS, worksOut } from "../../convex/lib/healthRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import type { IconName } from "./Icon";
import { kindName, valueParts, type Value } from "../lib/health";
import { deviceTimeZone, startOfDay } from "../lib/time";
import { alertNote, alertWords, type Reader } from "../lib/trends";

export type Person = FunctionReturnType<typeof api.health.people>[number];

// Where the rail, More and Home lead, in words that say nothing of anyone's
// Health.
export const HEALTH = { to: "/health", icon: "health", name: "Health", about: "Weight, sleep and more" } as const satisfies { icon: IconName; [key: string]: string };

// The pages of Health, as Chores and Rewards share a bar. Each is opened for
// the Member the page shows, by an id in the state of the navigation.
export function HealthNav({ whose }: { whose: string }) {
  const state = { whose };
  return (
    <nav aria-label="Pages of Health" className="seg seg-pages">
      <NavLink to="/health" end state={state}>
        Overview
      </NavLink>
      <NavLink to="/health/trends" state={state}>
        Trends
      </NavLink>
      <NavLink to="/health/visits" state={state}>
        Visits
      </NavLink>
      <NavLink to="/health/medications" state={state}>
        Medications
      </NavLink>
      <NavLink to="/health/reports" state={state}>
        Reports
      </NavLink>
    </nav>
  );
}

// Whether the way to Health is shown: not to a Member whose Access to it is
// Off, and not until that is known.
export function useHasHealth(): boolean {
  return (useQuery(api.health.people, {}) ?? []).length > 0;
}

// A value as large as what matters on its card.
export function ObservationValue({ o, unit }: { o: Value; unit: WeightUnit }) {
  return (
    <p className="obs-value">
      {valueParts(o, unit).map((part, i) => (
        <Fragment key={part.unit}>
          {i > 0 && " "}
          <span className="obs-part">
            {part.number}
            {part.unit !== "" && <span className="meta">{part.unit === "%" ? "%" : ` ${part.unit}`}</span>}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

// The last 90 days of each kind that has any then: the value of each day, the
// Baseline and the Alerts. Health and Trends both take them from here, so they
// never say two different things. An Error when it failed: the rest of the
// page does not need it.
export type Recent = Map<string, ReturnType<typeof worksOut>>;
export function useRecent(viewer: Doc<"members">, person: Person, now: number): Recent | Error | undefined {
  const since = startOfDay(now, BASELINE_DAYS - 1);
  const queries = useMemo((): RequestForQueries => ({ recent: { query: api.health.recent, args: { memberId: person._id, since } } }), [person._id, since]);
  const recent = useQueries(queries).recent as FunctionReturnType<typeof api.health.recent> | undefined | Error;
  // A Parent opens nobody else's but a Child's.
  const isChild = !person.isMe || viewer.role === "child";
  useEffect(() => {
    if (recent instanceof Error && !(recent instanceof ConvexError)) console.error("The Alerts could not load:", recent);
  }, [recent]);
  // Only the day matters: not again each minute, under someone who types.
  const today = startOfDay(now, 0);
  return useMemo(() => {
    if (!recent || recent instanceof Error) return recent;
    return new Map(recent.map(({ kind, points }) => [kind, worksOut({ kind, isChild, timeZone: deviceTimeZone(), now: today }, points)]));
  }, [recent, isChild, today]);
}

// Where a card or an Alert leads: whose, and which kind. In the state of the
// navigation, not in the address, which a browser keeps after a sign-out.
export type ToTrends = { whose: string; kind: string };

// What has drifted, in words, and nothing when nothing has. Only pages of
// Health show it.
export function Alerts({ title, recent, reader, unit, toTrends }: { title: string; recent: Recent | Error | undefined; reader: Reader; unit: WeightUnit; toTrends?: (kind: string) => ToTrends }) {
  const alerts = recent instanceof Map ? [...recent].flatMap(([kind, { alerts }]) => alerts.map((alert) => ({ kind, alert }))) : [];
  const failed = recent instanceof Error && !(recent instanceof ConvexError);
  if (alerts.length === 0 && !failed) return null;
  return (
    <div className="section gap-3">
      <div className="section-head">
        <h2>{title}</h2>
      </div>
      {failed ? (
        <p role="alert" className="refusal">The Alerts could not load.</p>
      ) : (
        <div className="card">
          <ul aria-label={title} className="drifts">
            {alerts.map(({ kind, alert }) => {
              const { title, text } = alertWords(kind, alert, reader, unit);
              return (
                <li key={`${kind} ${alert.part}`} className="drift">
                  <p className="row-title">{title}</p>
                  <p className="note">{text}</p>
                  {toTrends && (
                    <Link to="/health/trends" state={toTrends(kind)} aria-label={`See the trend of ${kindName(kind)}`} className="text-link">
                      See the trend
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="meta">{alertNote(reader)}</p>
        </div>
      )}
    </div>
  );
}

// Whether the device lost its connection, and not while the app connects for the
// first time.
export function useIsLost(): boolean {
  const { isWebSocketConnected, connectionRetries } = useConvexConnectionState();
  return !isWebSocketConnected && connectionRetries > 0;
}

// Said while the device has no connection. A change made then is kept by this
// page, neither saved nor refused, and sent once there is one. `saving` in
// words where "saved" is not what waits.
export function NoConnection({ saving = false }: { saving?: boolean | string }) {
  if (!useIsLost()) return null;
  return (
    <p role="status" className="form-msg status-msg lost-msg">
      {typeof saving === "string" ? saving : saving ? "No connection. This is saved as soon as there is one: keep this page open." : "No connection. What you see here may be out of date."}
    </p>
  );
}
