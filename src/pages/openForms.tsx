import { useEffect, type ReactNode } from "react";
import { DoseChangesProvider, useDoseChanges, type Place } from "./doseChanges";
import { EventDeletesProvider, WatchEventDeletes } from "./eventDeletes";
import { OpenDocumentProvider, useUnsavedDocument } from "./openDocument";
import { OpenEventProvider, useUnsavedEvent, WatchEvent } from "./openEvent";
import { addressOfEdit, OpenEventChangeProvider, useUnsavedEventChange, WatchEventChange } from "./openEventChange";
import type { Unsaved } from "./openForm";
import { OpenMedicationProvider, useUnsavedMedication } from "./openMedication";
import { OpenVisitProvider, useUnsavedVisit } from "./openVisit";
import { useSent } from "./sentWrites";

// Every form that waits for a Member who left its page, every change of a Dose that is
// not saved, and every Event that is being deleted, around the pages of a signed-in
// Member, so it goes with them.
export function OpenForms({ onUnsaved, children }: { onUnsaved: (unsaved: boolean) => void; children: ReactNode }) {
  return (
    <OpenVisitProvider>
      <OpenMedicationProvider>
        <OpenDocumentProvider>
          <OpenEventProvider>
            <OpenEventChangeProvider>
              <EventDeletesProvider>
                <DoseChangesProvider>
                  <Watch onUnsaved={onUnsaved} />
                  <WatchEvent />
                  <WatchEventChange />
                  <WatchEventDeletes />
                  {children}
                </DoseChangesProvider>
              </EventDeletesProvider>
            </OpenEventChangeProvider>
          </OpenEventProvider>
        </OpenDocumentProvider>
      </OpenMedicationProvider>
    </OpenVisitProvider>
  );
}

// Kept up to date above, where it outlives this: the session can end while
// something is not saved, and all of this goes at once then.
function Watch({ onUnsaved }: { onUnsaved: (unsaved: boolean) => void }) {
  const { isLost } = useUnsavedForms();
  useEffect(() => onUnsaved(isLost), [isLost, onUnsaved]);
  return null;
}

// Whether what is typed was sent, and nobody has said that it failed.
function useIsSent(changeId: string | undefined): boolean {
  const { stands } = useSent(changeId);
  return stands !== "none" && stands !== "failed";
}

// For the frame around the pages, which asks before a sign-out loses something:
// what is not saved, where it waits, and how to let all of it go. isLost is false
// when all there is is an Event, or a change to one, that was sent: it goes on without
// its Member, who then no longer hears what came of it.
export function useUnsavedForms(): Unsaved & { isLost: boolean; what: string; places: Place[] } {
  const event = useUnsavedEvent();
  const eventChange = useUnsavedEventChange();
  const [isEventSent, isChangeSent] = [useIsSent(event?.form?.typed.changeId), useIsSent(eventChange?.form?.typed.changeId)];
  const forms = [
    { form: useUnsavedVisit(), what: "a Visit", pathname: "/health/visits" },
    { form: useUnsavedMedication(), what: "a Medication", pathname: "/health/medications" },
    { form: useUnsavedDocument(), what: "a report", pathname: "/health/reports" },
    { form: event, what: "an Event", pathname: "/calendar/new", sent: isEventSent && "An Event you added" },
    { form: eventChange, what: "an Event", pathname: addressOfEdit(eventChange?.form?.opened?._id ?? ""), sent: isChangeSent && "What you changed in an Event" },
  ].filter(({ form }) => form?.unsaved);
  const doses = useDoseChanges();
  const lost = forms.filter(({ sent }) => !sent);
  const what = forms.flatMap(({ sent }) => (sent ? [`${sent} may not be on its calendar yet, and once you sign out the app does not tell you whether it got there.`] : []));
  if (lost.length > 0) what.push(`What you wrote about ${[...new Set(lost.map(({ what }) => what))].join(" and ")} is not saved.`);
  if (doses.unsaved) what.push("A change to a Dose is not saved.");
  return {
    unsaved: what.length > 0,
    isLost: lost.length > 0 || doses.unsaved,
    what: what.join(" "),
    places: [...forms.map(({ pathname }) => ({ pathname })), ...[...doses.changes.values()].map(({ place }) => place)],
    close: () => {
      forms.forEach(({ form }) => form?.close());
      doses.close();
    },
  };
}
