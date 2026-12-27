// The words for how an Event repeats.
import { describe, expect, it } from "vitest";
import { parseRepeats, type Every } from "../../convex/lib/calendarRepeats";
import { repeatsLines } from "./eventRepeats";

const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;
const said = (first: string, every: Every, end: { times: number } | { until: string }) => {
  const when = { firstDay: day(first), lastDay: day(first) };
  return repeatsLines(parseRepeats({ every, ...("until" in end ? { until: day(end.until) } : end) }, when));
};

describe("how an Event repeats", () => {
  it("is said with its last day and how many there are, whichever was typed", () => {
    expect(said("2027-01-12", "week", { times: 12 })).toEqual(["Every Tuesday until March 30, 12 times"]);
    // Until a Friday: the last one is on the Tuesday before.
    expect(said("2027-01-12", "week", { until: "2027-04-02" })).toEqual(["Every Tuesday until March 30, 12 times"]);
    expect(said("2027-01-12", "day", { times: 5 })).toEqual(["Every day until January 16, 5 times"]);
    expect(said("2027-01-12", "month", { times: 3 })).toEqual(["On the 12th of every month until March 12, 3 times"]);
  });

  it("has the year where the last one is in another than the first", () => {
    expect(said("2027-12-28", "week", { times: 2 })).toEqual(["Every Tuesday until January 4, 2028, 2 times"]);
    expect(said("2027-06-05", "year", { times: 4 })).toEqual(["Every year on June 5 until June 5, 2030, 4 times"]);
  });

  it("says that months or years without the day are left out, and only where there is one", () => {
    expect(said("2027-01-31", "month", { until: "2027-12-31" })).toEqual(["On the 31st of every month until December 31, 7 times", "Months without a 31st are left out"]);
    expect(said("2027-07-31", "month", { times: 2 })).toEqual(["On the 31st of every month until August 31, 2 times"]);
    expect(said("2027-01-30", "month", { times: 3 })).toEqual(["On the 30th of every month until April 30, 3 times", "Months without a 30th are left out"]);
    expect(said("2028-01-29", "month", { times: 3 })).toEqual(["On the 29th of every month until March 29, 3 times"]);
    expect(said("2028-02-29", "year", { times: 3 })).toEqual(["Every year on February 29 until February 29, 2036, 3 times", "Years without a February 29 are left out"]);
  });

  it("has the right ending for each day of a month", () => {
    const endings = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map((date) => /the (\S+)/.exec(said(`2027-07-${String(date).padStart(2, "0")}`, "month", { times: 2 })[0])![1]);
    expect(endings).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st"]);
  });
});
