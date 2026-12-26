import type { MedicationFields } from "../../convex/lib/medicationRules";
import { timingText } from "../lib/medications";

// A Medication as it reads everywhere in Health: its name, how much, and when.
export function MedicationText({ medication, now }: { medication: MedicationFields; now: number }) {
  return (
    <div className="row-main">
      <p className="row-title">
        {medication.name}
        {medication.amount !== undefined && <span className="meta"> {medication.amount}</span>}
      </p>
      <p className="meta">{timingText(medication, now)}</p>
    </div>
  );
}
