import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { dayOf } from "../../convex/lib/repeat";
import { userMessage } from "../lib/errors";
import { deviceTimeZone } from "../lib/time";
import { addressOfWeek } from "../lib/week";
import type { OpenForm } from "./openForm";

// What the forms of an Event and its deletion share: a write is on its way to the
// calendar for some seconds, and what comes of it is heard above the pages.

type Change = FunctionReturnType<typeof api.calendar.change>;

// What became of the write that was sent last; "none" for one that never was. An
// answer that fails leaves it open.
export function useSent(changeId: string | undefined): { stands: "none" | "waiting" | "sent" | "failed" | "notKnown"; reason?: string } {
  const queries = useMemo((): RequestForQueries => (changeId === undefined ? {} : { change: { query: api.calendar.change, args: { changeId } } }), [changeId]);
  const { change } = useQueries(queries) as { change?: Change | Error };
  if (changeId === undefined) return { stands: "none" };
  if (change === undefined) return { stands: "waiting" };
  return change instanceof Error ? { stands: "notKnown" } : { stands: change.status, reason: change.reason };
}

// What the app made of a tap: a write on its way, or a question to a Parent. A form
// counts it as typed, so that one that was sent is not one with nothing to lose.
export type Sent = { changeId?: string; proposalId?: string };

// What a form that is open knows of its last write, and how it sends one.
export function useSending<Opened, Typed extends Sent>({ form, change }: Pick<OpenForm<Opened, Typed>, "form" | "change">) {
  const { typed, saving } = form!;
  const { stands } = useSent(typed.changeId);
  const tryAgain = useMutation(api.calendar.tryAgain);
  // From the tap until the calendar's answer is known, whatever it is.
  const isSending = saving || stands === "waiting" || stands === "sent";

  async function send(ask: () => Promise<Sent>) {
    change({ saving: true, error: null });
    try {
      const { changeId, proposalId } = await ask();
      change({ saving: false, typed: { ...typed, changeId, proposalId } });
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }
  return {
    isSending,
    // Asked for as it stands in the form, and it may be there: it can be sent again as
    // it is, and in no other way.
    isNotKnown: !isSending && stands === "notKnown",
    send: (ask: () => Promise<Sent>) => void send(ask),
    sendAgain: () => void send(() => tryAgain({ changeId: typed.changeId! })),
  };
}

// What the week says once, when it shows what was done (Calendar.tsx).
export type Done = "added" | "changed" | "deleted";

// Leaves a page whose write arrived for the week that it is in.
export function useShowWeek(): (day: number, done: Done) => void {
  const navigate = useNavigate();
  return (day, done) => void navigate(addressOfWeek(day, dayOf(Date.now(), deviceTimeZone())), { replace: true, state: { done } });
}

// What a Child asked for, and what came of it (CalendarAsked.tsx).
export const ASKED_FOR = "/calendar/asked";
export type Wishes = FunctionReturnType<typeof api.calendar.wishes>;
// For useQueries, not useQuery, which throws: other pages stand without the answer.
export const WISHES: RequestForQueries = { wishes: { query: api.calendar.wishes, args: {} } };

// Leaves a page whose question went to a Parent for the list that it is in.
export function useShowAsked(): () => void {
  const navigate = useNavigate();
  return () => void navigate(ASKED_FOR, { replace: true, state: { isAsked: true } });
}
