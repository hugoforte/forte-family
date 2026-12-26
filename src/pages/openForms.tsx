import { useEffect, type ReactNode } from "react";
import { DoseChangesProvider, useDoseChanges, type Place } from "./doseChanges";
import { OpenDocumentProvider, useUnsavedDocument } from "./openDocument";
import { OpenEventProvider, useUnsavedEvent, WatchEvent } from "./openEvent";
import type { Unsaved } from "./openForm";
import { OpenMedicationProvider, useUnsavedMedication } from "./openMedication";
import { OpenVisitProvider, useUnsavedVisit } from "./openVisit";

// Every form that waits for a Member who left its page, and every change of a Dose
// that is not saved, around the pages of a signed-in Member, so it goes with them.
export function OpenForms({ onUnsaved, children }: { onUnsaved: (unsaved: boolean) => void; children: ReactNode }) {
  return (
    <OpenVisitProvider>
      <OpenMedicationProvider>
        <OpenDocumentProvider>
          <OpenEventProvider>
            <DoseChangesProvider>
              <Watch onUnsaved={onUnsaved} />
              <WatchEvent />
              {children}
            </DoseChangesProvider>
          </OpenEventProvider>
        </OpenDocumentProvider>
      </OpenMedicationProvider>
    </OpenVisitProvider>
  );
}

// Kept up to date above, where it outlives this: the session can end while
// something is not saved, and all of this goes at once then.
function Watch({ onUnsaved }: { onUnsaved: (unsaved: boolean) => void }) {
  const { unsaved } = useUnsavedForms();
  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);
  return null;
}

// For the frame around the pages, which asks before a sign-out loses something:
// what is not saved, where it waits, and how to let all of it go.
export function useUnsavedForms(): Unsaved & { what: string; places: Place[] } {
  const forms = [
    { form: useUnsavedVisit(), what: "a Visit", pathname: "/health/visits" },
    { form: useUnsavedMedication(), what: "a Medication", pathname: "/health/medications" },
    { form: useUnsavedDocument(), what: "a report", pathname: "/health/reports" },
    { form: useUnsavedEvent(), what: "an Event", pathname: "/calendar/new" },
  ].filter(({ form }) => form?.unsaved);
  const doses = useDoseChanges();
  const what: string[] = [];
  if (forms.length > 0) what.push(`What you wrote about ${forms.map(({ what }) => what).join(" and ")} is not saved.`);
  if (doses.unsaved) what.push("A change to a Dose is not saved.");
  return {
    unsaved: what.length > 0,
    what: what.join(" "),
    places: [...forms.map(({ pathname }) => ({ pathname })), ...[...doses.changes.values()].map(({ place }) => place)],
    close: () => {
      forms.forEach(({ form }) => form?.close());
      doses.close();
    },
  };
}
