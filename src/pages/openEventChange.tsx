import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { dayShown, isSameChange, typedFrom, type TypedChange } from "../lib/changedEvent";
import { failureWords } from "../lib/eventWrites";
import { deviceTimeZone } from "../lib/time";
import { openForm } from "./openForm";
import { useSent, useShowAsked, useShowWeek, type Sent } from "./sentWrites";

// The form of an Event that is there, or of one occurrence of a series, as somebody
// changes it. It is open until the change is on the calendar or a Parent was asked for
// it, whatever page is shown.

type Event = FunctionReturnType<typeof api.calendar.event>;
export type OpenedEvent = Event & { edit: NonNullable<Event["edit"]> };
// Whether the backend lets this Member change it here.
export const mayBeChanged = (e: Event): e is OpenedEvent => e.edit?.mayChange === true;

type Typed = TypedChange & Sent;

const { Provider, useOpen, useUnsaved } = openForm<OpenedEvent, Typed>({
  typedOf: (e) => {
    if (!e) throw new Error("A change is of an Event that is there");
    return typedFrom(e, deviceTimeZone());
  },
  isSame: isSameChange,
});
export { Provider as OpenEventChangeProvider, useOpen as useOpenEventChange, useUnsaved as useUnsavedEventChange };

export const addressOfEvent = (eventId: string) => `/calendar/event/${eventId}`;
export const addressOfEdit = (eventId: string) => `${addressOfEvent(eventId)}/edit`;

// Closes the form once the change is on the calendar or a Parent was asked for it, and
// shows the week that the Event is in now, or the question, to whoever still looks at the
// form. One that failed stays as it was typed.
export function WatchEventChange() {
  const { form, change, close } = useOpen();
  const proposalId = form?.typed.proposalId;
  const { stands, reason } = useSent(form?.typed.changeId);
  const { pathname } = useLocation();
  const [showWeek, showAsked] = [useShowWeek(), useShowAsked()];
  useEffect(() => {
    if (!form) return;
    const isLookedAt = pathname === addressOfEdit(form.opened!._id);
    if (proposalId !== undefined) {
      close();
      if (isLookedAt) showAsked();
    } else if (stands === "sent") {
      close();
      const day = dayShown(form.typed, deviceTimeZone());
      if (isLookedAt && day !== undefined) showWeek(day, "changed");
    } else if (stands === "failed") {
      change({ error: failureWords("change", reason) });
    }
  }, [stands, proposalId]);
  return null;
}
