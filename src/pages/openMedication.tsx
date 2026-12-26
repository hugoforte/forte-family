import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { EVERY_DAY, isAsNeeded, type Starts, type Timing } from "../../convex/lib/medicationRules";
import { dayOf } from "../../convex/lib/repeat";
import { deviceTimeZone, toDateInput } from "../lib/time";
import { openForm } from "./openForm";

// The form of a Medication that is open.

export type Medication = FunctionReturnType<typeof api.health.medication>;
// Which days: every other one is what most people mean by every few.
export type Pattern = "daily" | "weekly" | "other" | "few";
export type TypedMedication = {
  name: string;
  amount: string;
  asNeeded: boolean;
  // "08:00", as a time input holds it, and "" for one not filled in yet.
  times: string[];
  pattern: Pattern;
  // The days of the week, for "weekly".
  days: number[];
  // How many days, for "few", and the first of them for "other" too, as a date
  // input holds it.
  few: number;
  first: string;
  timeZone: string;
  remind: boolean;
  // When a change of an amount or a time starts.
  starts: Starts;
};

// The schedule that was set last, also one that starts tomorrow.
export const lastSchedule = ({ schedules }: Medication) => schedules[schedules.length - 1];

const pad = (n: number) => String(n).padStart(2, "0");
const toTimeInput = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

const daysFrom = ({ days, every, timeZone }: Pick<Timing, "days" | "every" | "timeZone">): Pick<TypedMedication, "pattern" | "days" | "few" | "first"> => ({
  pattern: every ? (every.days === 2 ? "other" : "few") : days.length % EVERY_DAY.length === 0 ? "daily" : "weekly",
  days: days.length < EVERY_DAY.length ? days : [],
  few: every && every.days > 2 ? every.days : 3,
  first: every ? toDateInput(every.first) : todayIn(timeZone),
});
const todayIn = (timeZone: string): string => toDateInput(dayOf(Date.now(), timeZone));

const typedFrom = ({ name, remind }: Medication, timing: Timing): TypedMedication => ({
  name,
  amount: timing.amount ?? "",
  asNeeded: isAsNeeded(timing),
  times: isAsNeeded(timing) ? [""] : timing.times.map(toTimeInput),
  ...daysFrom(timing),
  timeZone: timing.timeZone,
  remind,
  starts: "tomorrow",
});

// What the form holds for one that is added again. A new one has Reminders
// unless the Member takes the tick away.
export const typedOf = (medication: Medication | null): TypedMedication =>
  medication
    ? typedFrom(medication, lastSchedule(medication))
    : { name: "", amount: "", asNeeded: false, times: [""], ...daysFrom({ days: EVERY_DAY, timeZone: deviceTimeZone() }), timeZone: deviceTimeZone(), remind: true, starts: "tomorrow" };
// The same for one that was stopped and is added again: its days are counted
// from today on, not from a day before it was stopped.
export function typedAgain(stopped: Medication): TypedMedication {
  const typed = typedOf(stopped);
  return { ...typed, first: todayIn(typed.timeZone) };
}

export const {
  Provider: OpenMedicationProvider,
  useOpen: useOpenMedication,
  useUnsaved: useUnsavedMedication,
} = openForm<Medication, TypedMedication>({ typedOf, isSame: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
