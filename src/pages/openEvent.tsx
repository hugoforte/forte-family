import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { failureWords } from "../lib/eventWrites";
import { dayOfTyped, type TypedEvent } from "../lib/newEvent";
import { openForm } from "./openForm";
import { useSent, useShowAsked, useShowWeek, type Sent } from "./sentWrites";

// The form of a new Event that is open, also while the Event is on its way to its
// calendar. That goes on whatever page is shown, so what comes of it is heard here,
// above the pages.

type Typed = TypedEvent & Sent;

const { Provider, useOpen, useUnsaved } = openForm<never, Typed>({
  typedOf: () => {
    throw new Error("A new Event opens with the times of its day");
  },
  isSame: (a, b) => JSON.stringify(a) === JSON.stringify(b),
});
export { Provider as OpenEventProvider, useOpen as useOpenEvent, useUnsaved as useUnsavedEvent };

// The opener of one that has its day and time from a Visit (PutOnCalendar.tsx). It does
// not say which, and goes with the form.
export const FROM_VISIT = "visit";
// The state of the address for a form that was filled in on the page before. The browser
// keeps it in its history, so it holds nothing of what was filled in.
export const FILLED = { isFilled: true };

// Closes the form once its Event is on the calendar or a Parent was asked for it, and
// shows the week it is in, or the question, to whoever still looks at the form. One that
// failed stays as it was typed.
export function WatchEvent() {
  const { form, change, close } = useOpen();
  const proposalId = form?.typed.proposalId;
  const { stands, reason } = useSent(form?.typed.changeId);
  const { pathname } = useLocation();
  const [showWeek, showAsked] = [useShowWeek(), useShowAsked()];
  useEffect(() => {
    if (!form) return;
    if (proposalId !== undefined) {
      close();
      if (pathname === "/calendar/new") showAsked();
    } else if (stands === "sent") {
      close();
      const day = dayOfTyped(form.typed);
      if (pathname === "/calendar/new" && day !== undefined) showWeek(day, "added");
    } else if (stands === "failed") {
      change({ error: failureWords("add", reason) });
    }
  }, [stands, proposalId]);
  return null;
}
