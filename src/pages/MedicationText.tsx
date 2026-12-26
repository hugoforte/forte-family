import type { MedicationFields } from "../../convex/lib/medicationRules";
import { reminderText, timingText } from "../lib/medications";

// A Medication as it reads everywhere in Health: its name, how much, and when.
// `isChoice`: where someone chooses between two, also that it has no Reminder.
export function MedicationText({ medication, now, isChoice = false }: { medication: MedicationFields; now: number; isChoice?: boolean }) {
  return (
    <div className="row-main">
      <p className="row-title">
        {medication.name}
        {medication.amount !== undefined && <span className="meta"> {medication.amount}</span>}
      </p>
      <p className="meta">
        {timingText(medication, now)}
        {reminderText(medication, isChoice)}
      </p>
    </div>
  );
}
