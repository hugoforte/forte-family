import { useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { dayOf } from "../../convex/lib/repeat";
import { dayOfTyped, type TypedEvent } from "../lib/newEvent";
import { deviceTimeZone } from "../lib/time";
import { addressOfWeek } from "../lib/week";
import { openForm } from "./openForm";

// The form of a new Event that is open, also while the Event is on its way to its
// calendar. That goes on whatever page is shown, so what comes of it is heard here,
// above the pages.

// changeId: the last time that the app was asked to add it. It counts as typed, so
// that a form that was sent is not one with nothing to lose.
type Typed = TypedEvent & { changeId?: string };

const { Provider, useOpen, useUnsaved } = openForm<never, Typed>({
  typedOf: () => {
    throw new Error("A new Event opens with the times of its day");
  },
  isSame: (a, b) => JSON.stringify(a) === JSON.stringify(b),
});
export { Provider as OpenEventProvider, useOpen as useOpenEvent, useUnsaved as useUnsavedEvent };

type Change = FunctionReturnType<typeof api.calendar.change>;

// What became of the Event that was sent last; "none" for one that never was. An
// answer that fails leaves it open.
export function useSent(changeId: string | undefined): { stands: "none" | "waiting" | "sent" | "failed" | "notKnown"; reason?: string } {
  const queries = useMemo((): RequestForQueries => (changeId === undefined ? {} : { change: { query: api.calendar.change, args: { changeId } } }), [changeId]);
  const { change } = useQueries(queries) as { change?: Change | Error };
  if (changeId === undefined) return { stands: "none" };
  if (change === undefined) return { stands: "waiting" };
  return change instanceof Error ? { stands: "notKnown" } : { stands: change.status, reason: change.reason };
}

// Why it is not on the calendar, and what to do.
const REASONS: Record<string, string> = {
  notAllowed: "The calendar takes no Events from the app right now, so nothing was added.",
  notTaken: "The calendar did not take the Event as it is, so nothing was added. Change it, and try again.",
  unavailable: "The calendar cannot be reached right now, so nothing was added. Try again in a few minutes.",
  gone: "The Event was added, and somebody has deleted it since. Add it again if you still want it.",
};
const FAILED = "The Event could not be added.";

// Closes the form once its Event is on the calendar, and shows the week it is in to
// whoever still looks at the form. One that failed stays as it was typed.
export function WatchEvent() {
  const { form, change, close } = useOpen();
  const { stands, reason } = useSent(form?.typed.changeId);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!form) return;
    if (stands === "sent") {
      close();
      const day = dayOfTyped(form.typed);
      if (pathname === "/calendar/new" && day !== undefined) void navigate(addressOfWeek(day, dayOf(Date.now(), deviceTimeZone())), { replace: true, state: { isAdded: true } });
    } else if (stands === "failed") {
      change({ error: REASONS[reason ?? ""] ?? FAILED });
    }
  }, [stands]);
  return null;
}
