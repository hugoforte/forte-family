import type { MedicationFields } from "../../convex/lib/medicationRules";
import { reminderText, timingText } from "../lib/medications";

// A Medication as it reads everywhere in Health: its name, how much, and when.
// `isChoice`: where someone chooses between two, also that it has no Reminder.
// `starts`: when it does, if that is later.
export function MedicationText({ medication, now, starts, isChoice = false }: { medication: MedicationFields; now: number; starts?: number; isChoice?: boolean }) {
  return (
    <div className="row-main">
      <p className="row-title">
        {medication.name}
        {medication.amount !== undefined && <span className="meta"> {medication.amount}</span>}
      </p>
      <p className="meta">
        {timingText(medication, now, starts)}
        {reminderText(medication, isChoice)}
      </p>
    </div>
  );
}
