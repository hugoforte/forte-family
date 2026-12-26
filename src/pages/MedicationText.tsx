import type { MedicationFields } from "../../convex/lib/medicationRules";
import { reminderText, timingText, type Span } from "../lib/medications";

// A Medication as it reads everywhere in Health: its name, how much, and when.
// `isChoice`: where someone chooses between two, also that it has no Reminder.
// `span`: from when until when it is taken like that.
export function MedicationText({ medication, now, span, isChoice = false }: { medication: MedicationFields; now: number; span?: Span; isChoice?: boolean }) {
  return (
    <div className="row-main">
      <p className="row-title">
        {medication.name}
        {medication.amount !== undefined && <span className="meta"> {medication.amount}</span>}
      </p>
      <p className="meta">
        {timingText(medication, now, span)}
        {reminderText(medication, isChoice)}
      </p>
    </div>
  );
}
