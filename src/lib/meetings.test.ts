import { afterEach, describe, expect, it, vi } from "vitest";
import { END, IMPROVE, LOOK_BACK } from "../../convex/lib/familyMeetingRules";
import { dayOf } from "../../convex/lib/repeat";
import { byAgentText, fromTimeInput, longDay, meetingDay, minutesSoFar, nextMeetingText, nextTime, placeName, toTimeInput, weekdayName, WORDLESS } from "./meetings";

const zone = (timeZone: string) =>
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(() => ({ timeZone }) as Intl.ResolvedDateTimeFormatOptions);
afterEach(() => void vi.restoreAllMocks());

describe("the words for the Family Meeting", () => {
  it("name the days of the week and a day by its number", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(weekdayName)).toEqual(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
    expect(longDay(dayOf(Date.UTC(2027, 0, 10, 12), "UTC"))).toBe("Sunday, January 10");
  });

  it.each([
    [0, "00:00"],
    [17 * 60, "17:00"],
    [23 * 60 + 59, "23:59"],
  ])("give %i minutes to a field for a time and back", (minutes, value) => {
    expect(toTimeInput(minutes)).toBe(value);
    expect(fromTimeInput(value)).toBe(minutes);
  });

  it("take an empty field for no time", () => expect(fromTimeInput("")).toBeUndefined());

  it("say that an Agent put it there, as long as there are words of it", () => {
    const key = "a-agent";
    expect([{ key }, { key: "a" }, { key, isWordless: true as const }, { key, isGone: true as const }, undefined].map(byAgentText)).toEqual(["An Agent put this on the agenda", undefined, undefined, undefined, undefined]);
  });

  it("name each place of a Meeting, and one without words", () => {
    const items = [{ key: "a", text: "A later bedtime" }, { key: "b", text: "", isWordless: true as const }];
    expect([LOOK_BACK, "a", "b", IMPROVE, END, "gone"].map((place) => placeName(place, items))).toEqual(["What we said we would do", "A later bedtime", WORDLESS, "How we improve as a family", "The end", undefined]);
  });

  it("say how long a Meeting goes on, in whole minutes, and never less than none", () => {
    expect([0, 59_999, 60_000, 24 * 60_000, -5].map((ms) => minutesSoFar(1000, 1000 + ms))).toEqual(["0 minutes", "0 minutes", "1 minute", "24 minutes", "0 minutes"]);
  });

  it("name the day of a past Meeting, with its year when that is another one", () => {
    const now = new Date(2027, 0, 10, 12).getTime();
    expect(meetingDay(new Date(2027, 0, 3, 17).getTime(), now)).toBe("Sunday, January 3");
    expect(meetingDay(new Date(2026, 11, 27, 17).getTime(), now)).toBe("Sunday, December 27, 2026");
  });
});

describe("when the next Family Meeting is", () => {
  const days = { weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago", leftOut: [] as number[] };
  // Saturday, January 9, at 9 in the morning in Chicago.
  const saturday = Date.UTC(2027, 0, 9, 15);
  const DAY = 24 * 60 * 60_000;

  it.each([
    ["the day before", saturday, "Sunday, January 10, 5:00 PM", "tomorrow"],
    ["on the day", saturday + DAY, "Sunday, January 10, 5:00 PM", "today"],
    // It is Monday in London by then, and still Sunday on the Family's clock.
    ["late on the day", Date.UTC(2027, 0, 11, 5), "Sunday, January 10, 5:00 PM", "today"],
    ["the day after", saturday + 2 * DAY, "Sunday, January 17, 5:00 PM", "in 6 days"],
    // The clocks go forward on March 14, at two in the morning.
    ["over the night of the clock change", Date.UTC(2027, 2, 13, 15), "Sunday, March 14, 5:00 PM", "tomorrow"],
  ])("is said %s", (_, now, when, far) => {
    zone("America/Chicago");
    expect(nextMeetingText(days, now)).toEqual({ next: { day: expect.any(Number), when, far }, leftOut: [] });
  });

  it("goes past a week that is left out, and says which", () => {
    zone("America/Chicago");
    const first = nextMeetingText(days, saturday).next!.day;
    expect(nextMeetingText({ ...days, leftOut: [first] }, saturday)).toMatchObject({ next: { when: "Sunday, January 17, 5:00 PM", far: "in 8 days" }, leftOut: [first] });
  });

  it("is none when every week ahead is left out", () => {
    zone("America/Chicago");
    const first = nextMeetingText(days, saturday).next!.day;
    expect(nextMeetingText({ ...days, leftOut: Array.from({ length: 12 }, (_, week) => first + week * 7) }, saturday).next).toBeUndefined();
  });

  it("gives the day by which a Task is done: that of the next one after today, or a week from today when none is known", () => {
    zone("America/Chicago");
    const sunday = nextMeetingText(days, saturday).next!.day;
    expect(nextTime(days, saturday)).toEqual({ day: sunday, isMeeting: true });
    // At the table on that Sunday the next one is a week later.
    expect(nextTime(days, saturday + DAY)).toEqual({ day: sunday + 7, isMeeting: true });
    expect(nextTime({ ...days, leftOut: [sunday + 7] }, saturday + DAY)).toEqual({ day: sunday + 14, isMeeting: true });
    const none = { day: sunday - 1 + 7, isMeeting: false };
    expect(nextTime(undefined, saturday)).toEqual(none);
    expect(nextTime({ ...days, leftOut: Array.from({ length: 12 }, (_, week) => sunday + week * 7) }, saturday)).toEqual(none);
  });

  it("is said by the Family's clock to whoever is elsewhere, with what theirs says then", () => {
    zone("Europe/London");
    const { next } = nextMeetingText(days, saturday);
    expect(next).toMatchObject({ when: "Sunday, January 10, 5:00 PM", far: "tomorrow" });
    expect(next!.elsewhere).toMatch(/^By the clock of Chicago\. Where you are now that is .+\.$/);
  });
});
