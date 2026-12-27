// How an Event repeats, in words: in the form before the tap, for the Parent who is asked,
// and in the list of what the app changed. They say its last day and how many there are,
// whichever of the two somebody typed (convex/lib/calendarRepeats.ts).
import type { EventRepeats } from "../../convex/lib/calendarRepeats";

const DAY_MS = 24 * 60 * 60_000;
const words = (day: number, how: Intl.DateTimeFormatOptions): string => new Date(day * DAY_MS).toLocaleDateString(undefined, { ...how, timeZone: "UTC" });

const ENDINGS = ["th", "st", "nd", "rd"];
// Of a day of the month: "31st", and "11th" to "13th".
const numbered = (date: number): string => `${date}${(date > 10 && date < 14 ? undefined : ENDINGS[date % 10]) ?? "th"}`;

// The day of the first one, and whether a month or a year between them has none: counted
// back from the last one, which is on the same day of the week, the month or the year.
function startOf({ every, until, times }: EventRepeats): { first: number; isWithGaps: boolean } {
  if (every === "day" || every === "week") return { first: until - (times - 1) * (every === "day" ? 1 : 7), isWithGaps: false };
  const last = new Date(until * DAY_MS);
  let first = until;
  let steps = 0;
  for (let left = times - 1; left > 0; ) {
    steps++;
    const at = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - steps * (every === "month" ? 1 : 12), last.getUTCDate()));
    if (at.getUTCDate() !== last.getUTCDate()) continue;
    first = at.getTime() / DAY_MS;
    left--;
  }
  return { first, isWithGaps: steps > times - 1 };
}

// "Every Tuesday until March 30, 12 times", and a second line where months or years are
// left out.
export function repeatsLines(repeats: EventRepeats): string[] {
  const { every, until, times } = repeats;
  const { first, isWithGaps } = startOf(repeats);
  const inMonth = numbered(new Date(until * DAY_MS).getUTCDate());
  const inYear = words(until, { month: "long", day: "numeric" });
  const how = { day: "Every day", week: `Every ${words(until, { weekday: "long" })}`, month: `On the ${inMonth} of every month`, year: `Every year on ${inYear}` }[every];
  const isSameYear = new Date(first * DAY_MS).getUTCFullYear() === new Date(until * DAY_MS).getUTCFullYear();
  const line = `${how} until ${words(until, { month: "long", day: "numeric", ...(!isSameYear && { year: "numeric" }) })}, ${times} times`;
  return isWithGaps ? [line, every === "month" ? `Months without a ${inMonth} are left out` : `Years without a ${inYear} are left out`] : [line];
}
