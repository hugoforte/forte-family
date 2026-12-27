// What a push about Tasks says, and when a Member can have the one of the
// morning. Free of the database, so the page offers the same times that the
// backend takes (lib/taskReminders.ts).
import type { PushMessage, TaskNotice } from "./pushConfig";

const MINUTE = 60_000;

// The backend looks for what is due so often, on each quarter of an hour
// (crons.ts), so a morning begins on one of them.
export const LOOKS_EVERY = 15 * MINUTE;
const QUARTER = LOOKS_EVERY / MINUTE;
const [FIRST_MORNING, LAST_MORNING] = [4 * 60, 12 * 60];
export const USUAL_MORNING = 7 * 60 + 30;

// In minutes past midnight.
export const MORNINGS: readonly number[] = Array.from({ length: (LAST_MORNING - FIRST_MORNING) / QUARTER + 1 }, (_, i) => FIRST_MORNING + i * QUARTER);

// A title may be long, and a push holds 4 KB.
const MOST_TITLES = 3;
const MOST_OF_A_TITLE = 60;
// Never through an emoji: half of one is no text.
const inShort = (title: string) => (title.length > MOST_OF_A_TITLE ? `${title.slice(0, MOST_OF_A_TITLE).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : title);

const list = new Intl.ListFormat("en-US", { type: "conjunction" });
const titlesOf = (tasks: readonly { title: string }[]) =>
  list.format([...tasks.slice(0, MOST_TITLES).map(({ title }) => inShort(title)), ...(tasks.length > MOST_TITLES ? [`${tasks.length - MOST_TITLES} more`] : [])]);

const HEADS: Record<TaskNotice["kind"], (isOne: boolean) => string> = {
  morning: (isOne) => `${isOne ? "is" : "are"} due today`,
  due: (isOne) => `${isOne ? "is" : "are"} due`,
  given: (isOne) => `${isOne ? "was" : "were"} given to you`,
};

// It names no Task and nobody, unless the Member asked for the titles: a lock
// screen shows it to whoever is near. It opens the one Task that it is about, or
// their list. The tag tells the device that a second copy is the same notice.
// `late` is how many more are late, of which it says only that.
export function noticeOf(notice: TaskNotice, tasks: readonly { _id: string; title: string }[], showTitles: boolean, late = 0): PushMessage {
  const isOne = tasks.length === 1;
  const isAlone = isOne && late === 0;
  const moment = notice.kind === "morning" ? notice.day : notice.kind === "due" ? notice.until : notice.at;
  return {
    title: `${isOne ? "A Task" : `${tasks.length} Tasks`} ${HEADS[notice.kind](isOne)}${late > 0 ? `, ${late} ${late === 1 ? "is" : "are"} late` : ""}`,
    body: showTitles ? titlesOf(tasks) : `Open the app to see ${isAlone ? "it" : "them"}.`,
    url: isAlone ? `/tasks/task/${tasks[0]._id}` : "/tasks",
    tag: `tasks-${notice.kind}-${moment}`,
  };
}
