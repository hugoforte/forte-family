import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { EVERY_DAY, isAsNeeded, type Timing } from "../../convex/lib/medicationRules";
import type { Starts } from "../../convex/lib/medications";
import { deviceTimeZone } from "../lib/time";
import { openForm } from "./openForm";

// The form of a Medication that is open.

export type Medication = FunctionReturnType<typeof api.health.medication>;
export type TypedMedication = {
  name: string;
  amount: string;
  asNeeded: boolean;
  // "08:00", as a time input holds it, and "" for one not filled in yet.
  times: string[];
  days: number[];
  timeZone: string;
  remind: boolean;
  // When a change of an amount or a time starts.
  starts: Starts;
};

// The schedule that was set last, also one that starts tomorrow.
export const lastSchedule = ({ schedules }: Medication) => schedules[schedules.length - 1];

const pad = (n: number) => String(n).padStart(2, "0");
const toTimeInput = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

const typedFrom = ({ name, remind }: Medication, timing: Timing): TypedMedication => ({
  name,
  amount: timing.amount ?? "",
  asNeeded: isAsNeeded(timing),
  times: isAsNeeded(timing) ? [""] : timing.times.map(toTimeInput),
  days: isAsNeeded(timing) ? EVERY_DAY : timing.days,
  timeZone: timing.timeZone,
  remind,
  starts: "tomorrow",
});

// What the form holds for one that is added again. A new one has Reminders
// unless the Member takes the tick away.
export const typedOf = (medication: Medication | null): TypedMedication =>
  medication
    ? typedFrom(medication, lastSchedule(medication))
    : { name: "", amount: "", asNeeded: false, times: [""], days: EVERY_DAY, timeZone: deviceTimeZone(), remind: true, starts: "tomorrow" };

export const {
  Provider: OpenMedicationProvider,
  useOpen: useOpenMedication,
  useUnsaved: useUnsavedMedication,
} = openForm<Medication, TypedMedication>({ typedOf, isSame: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
