// Baselines and Alerts (glossary), worked out from a Member's Observations and
// stored nowhere. Free of the database: the app works them out for its page.
//
// They count in days, not in Observations: each calendar day has one value,
// however often a Member measured on it. A wrong Alert worries a Family, so
// wherever a rule could go either way, there is no Alert.
//
// Everything is in the unit it is stored in, so a Member who reads pounds gets
// the same answer as one who reads kilograms.
import type { ObservationFields, ObservationKind } from "./observationRules";
import { dayOf } from "./repeat";

// How far back a Baseline looks, today included, and how many days of those
// need a value.
export const BASELINE_DAYS = 90;
export const DAYS_FOR_BASELINE = 14;
// The share of the days left out at each end: a Baseline is the middle 80%.
const LEFT_OUT = 0.1;
// How many days one after the other are outside before it is an Alert.
export const DAYS_FOR_ALERT = 3;

// How far outside the Baseline a day is before it counts for an Alert, in the
// stored unit: up to this is what one scale or cuff differs from itself, or
// one night from the next. No limit of health. A Height has no Baseline: it
// only grows.
const LEAST_DRIFT = new Map<string, number>([
  ["weight", 0.5],
  ["bodyFat", 0.5],
  ["bloodPressure", 3],
  ["pulse", 3],
  ["sleep", 30],
] satisfies [ObservationKind, number][]);

// What grows with a Child. Their usual range would always lag behind them, and
// call growing a drift.
const GROWS = new Set<string>(["weight", "bodyFat"] satisfies ObservationKind[]);

export const hasBaseline = (kind: string, isChild: boolean): boolean => LEAST_DRIFT.has(kind) && !(isChild && GROWS.has(kind));

export type Range = { low: number; high: number };
// A calendar day (repeat.ts), and its one value.
export type DayValue = { day: number; value: number; second?: number };
// For a blood pressure, `value` is the upper number and `second` the lower.
export type Baseline = { value: Range; second?: Range };
export type Alert = {
  part: "value" | "second";
  side: "above" | "below";
  // The first and the last day of the drift, and what it is outside of.
  from: number;
  to: number;
  usual: Range;
};

const ascending = (a: number, b: number) => a - b;

// The value so far into the sorted ones, between two where it falls there.
function quantile(sorted: number[], share: number): number {
  const place = (sorted.length - 1) * share;
  const below = sorted[Math.floor(place)];
  return below + (sorted[Math.ceil(place)] - below) * (place % 1);
}

// The one value of each day that has any, oldest first: the middle one, so a
// slip among several does not count. For Sleep the longest, because a nap does
// not make the night shorter. The two numbers of a blood pressure are each
// taken on their own.
export function dayValues(kind: string, observations: ObservationFields[], timeZone: string): DayValue[] {
  const days = new Map<number, ObservationFields[]>();
  for (const o of observations) {
    const day = dayOf(o.at, timeZone);
    const others = days.get(day);
    if (others) others.push(o);
    else days.set(day, [o]);
  }
  const share = kind === "sleep" ? 1 : 0.5;
  return [...days]
    .sort(([a], [b]) => a - b)
    .map(([day, of]) => {
      const seconds = of.flatMap((o) => (o.second === undefined ? [] : [o.second]));
      return {
        day,
        value: quantile(of.map((o) => o.value).sort(ascending), share),
        ...(seconds.length > 0 ? { second: quantile(seconds.sort(ascending), share) } : {}),
      };
    });
}

function usualOf(values: number[]): Range | undefined {
  if (values.length < DAYS_FOR_BASELINE) return undefined;
  const sorted = [...values].sort(ascending);
  return { low: quantile(sorted, LEFT_OUT), high: quantile(sorted, 1 - LEFT_OUT) };
}

// The days up to now on which a number was outside its Baseline, all on one
// side: one day after the other without a gap, the last of them today, or
// yesterday while today has no value. A blood pressure can have an Alert for
// each of its numbers.
function alertsOf(least: number, baseline: Baseline, days: DayValue[], today: number): Alert[] {
  const newestFirst = [...days].reverse();
  return (["value", "second"] as const).flatMap((part) => {
    const usual = baseline[part];
    if (!usual) return [];
    const sideOf = (d: DayValue) => {
      const value = d[part];
      if (value === undefined) return undefined;
      return value > usual.high + least ? "above" : value < usual.low - least ? "below" : undefined;
    };
    const { day: to } = newestFirst[0];
    const side = sideOf(newestFirst[0]);
    if (!side || to < today - 1) return [];
    let length = 1;
    while (newestFirst[length]?.day === to - length && sideOf(newestFirst[length]) === side) length++;
    return length < DAYS_FOR_ALERT ? [] : [{ part, side, from: to - length + 1, to, usual }];
  });
}

// What one Member's Observations of one kind say of the last 90 days: the
// value of each day, their Baseline once 14 of those days have a value, and
// the Alerts. `now` and the time zone say which day is today; what is dated
// after it does not count yet.
export function worksOut(
  { kind, isChild, timeZone, now }: { kind: string; isChild: boolean; timeZone: string; now: number },
  observations: ObservationFields[],
): { days: DayValue[]; baseline?: Baseline; alerts: Alert[] } {
  const today = dayOf(now, timeZone);
  const days = dayValues(kind, observations, timeZone).filter(({ day }) => day > today - BASELINE_DAYS && day <= today);
  const value = hasBaseline(kind, isChild) ? usualOf(days.map((d) => d.value)) : undefined;
  if (!value) return { days, alerts: [] };
  const second = usualOf(days.flatMap((d) => (d.second === undefined ? [] : [d.second])));
  const baseline = second ? { value, second } : { value };
  return { days, baseline, alerts: alertsOf(LEAST_DRIFT.get(kind)!, baseline, days, today) };
}
