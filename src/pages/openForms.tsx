import { useEffect, type ReactNode } from "react";
import type { Unsaved } from "./openForm";
import { OpenMedicationProvider, useUnsavedMedication } from "./openMedication";
import { OpenVisitProvider, useUnsavedVisit } from "./openVisit";

// Every form of Health that waits for a Member who left its page, around the
// pages of a signed-in Member, so it goes with them.
export function OpenForms({ onUnsaved, children }: { onUnsaved: (unsaved: boolean) => void; children: ReactNode }) {
  return (
    <OpenVisitProvider>
      <OpenMedicationProvider>
        <Watch onUnsaved={onUnsaved} />
        {children}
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
// what of, on which pages it waits, and how to let all of it go.
export function useUnsavedForms(): Unsaved & { what: string; paths: string[] } {
  const forms = [
    { form: useUnsavedVisit(), what: "a Visit", path: "/health/visits" },
    { form: useUnsavedMedication(), what: "a Medication", path: "/health/medications" },
  ].filter(({ form }) => form?.unsaved);
  return {
    unsaved: forms.length > 0,
    what: forms.map(({ what }) => what).join(" and "),
    paths: forms.map(({ path }) => path),
    close: () => forms.forEach(({ form }) => form?.close()),
  };
}
