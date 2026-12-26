import type { MedicationFields, Schedule } from "../../convex/lib/medicationRules";
import { reminderText, timingText, type Span } from "../lib/medications";
import { formatDate, startOfDay } from "../lib/time";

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

// How it is taken from a day ahead on, under how it is now.
export function NextSchedule({ next, now }: { next: Schedule; now: number }) {
  return (
    <p className="note w-full">
      From {startOfDay(next.from, 0) === startOfDay(now, -1) ? "tomorrow" : formatDate(next.from, now)}: {next.amount !== undefined && `${next.amount}, `}
      {timingText(next, now, next).replace(/^(Every|As)/, (word) => word.toLowerCase())}
    </p>
  );
}
