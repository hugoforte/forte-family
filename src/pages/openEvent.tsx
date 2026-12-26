import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { failureWords } from "../lib/eventWrites";
import { dayOfTyped, type TypedEvent } from "../lib/newEvent";
import { openForm } from "./openForm";
import { useSent, useShowWeek } from "./sentWrites";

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

// Closes the form once its Event is on the calendar, and shows the week it is in to
// whoever still looks at the form. One that failed stays as it was typed.
export function WatchEvent() {
  const { form, change, close } = useOpen();
  const { stands, reason } = useSent(form?.typed.changeId);
  const { pathname } = useLocation();
  const showWeek = useShowWeek();
  useEffect(() => {
    if (!form) return;
    if (stands === "sent") {
      close();
      const day = dayOfTyped(form.typed);
      if (pathname === "/calendar/new" && day !== undefined) showWeek(day, "added");
    } else if (stands === "failed") {
      change({ error: failureWords("add", reason) });
    }
  }, [stands]);
  return null;
}
