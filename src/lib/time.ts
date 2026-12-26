// A datetime-local input holds the device's local wall-clock time as
// "YYYY-MM-DDTHH:mm".
const pad = (n: number) => String(n).padStart(2, "0");

export function toLocalInput(at: number | undefined): string {
  if (at === undefined) return "";
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): number | undefined {
  if (!value) return undefined;
  const at = new Date(value).getTime();
  return Number.isNaN(at) ? undefined : at;
}

// The device's time zone, which a Chore keeps so it repeats at the same
// wall-clock time.
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function formatDay(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function formatWhen(at: number): string {
  return new Date(at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// With the year when it is not this one, for what may be years old.
export function formatWhenInYears(at: number, now: number): string {
  if (new Date(at).getFullYear() === new Date(now).getFullYear()) return formatWhen(at);
  return new Date(at).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// "just now", "5 min ago", "3 h ago", then "yesterday" and "6 days ago" by the
// calendar, and after a month the day itself.
export function agoText(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return minutes < -1 ? formatWhenInYears(at, now) : "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  // Rounded: a day on which the clocks change is an hour shorter or longer.
  const days = Math.round((midnight(now) - midnight(at)) / (24 * 60 * 60_000));
  if (days === 0) return `${Math.floor(minutes / 60)} h ago`;
  if (days === 1) return "yesterday";
  if (days <= 30) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
