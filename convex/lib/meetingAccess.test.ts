// Which files reach the agenda and the Family Meeting. healthAccess.test.ts keeps every
// file from reading a table that it does not name in place, so the name of the table is
// enough to look for here.
import { describe, expect, it } from "vitest";

// Every backend file but the tests, what they share and Convex's generated code, by its
// path from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../test.*.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const files = (pattern: RegExp) => Object.keys(sources).filter((path) => pattern.test(sources[path])).sort();
// The files that import one of these.
const importers = (name: string) => files(new RegExp(`from "(\\./|\\.\\./)*(lib/)?${name}"`));

describe("the way to the Family Meeting", () => {
  it("is one file for the agenda and one for the Meeting: no other names their tables", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["meetings.ts", "familyMeeting.ts", "mcp.ts", "worker.ts", "seed.ts", "lib/meetingRules.ts"]));
    expect(files(/"agendaItems"/)).toEqual(["lib/meetings.ts"]);
    expect(files(/"agendaTakenOff"/)).toEqual(["lib/meetings.ts"]);
    expect(files(/"agendaByAgents"/)).toEqual(["lib/meetings.ts"]);
    expect(files(/"meetingSettings"/)).toEqual(["lib/meetings.ts"]);
    expect(files(/"meetingItems"/)).toEqual(["lib/familyMeeting.ts"]);
    expect(files(/"meetingLines"/)).toEqual(["lib/familyMeeting.ts"]);
    // The name of this one is that of the Area too.
    expect(files(/(query|get|insert|patch|replace|delete|normalizeId)\("meetings"/)).toEqual(["lib/familyMeeting.ts", "lib/meetingUnderWay.ts"]);
  });

  // A lock screen shows the Reminder, so the code of it knows when the Meeting is, and
  // nothing of what is on the agenda.
  it("is not open to the Reminder but for the time", () => {
    expect(files(/"meetingReminders"/)).toEqual(["lib/meetingReminders.ts"]);
    expect(importers("meetingReminders")).toEqual(["meetingReminders.ts", "members.ts", "push.ts", "taskReminders.ts"]);
    const code = sources["lib/meetingReminders.ts"];
    expect([...code.matchAll(/import \{ ([^}]*) \} from "\.\/(meetings|familyMeeting|meetingUnderWay)"/g)].map(([, names]) => names)).toEqual(["readMeetingDays, viewerWith", "newestMeeting", "isEmpty"]);
    expect(code).not.toMatch(/\bconsole\b|\bError\(/);
  });

  // The Standing Items lie on the table, so their file asks each Area for what it shows to
  // everyone, by these functions and no others, and knows nothing of what is on the agenda.
  it("lets the Standing Items see what the Areas show to everyone, and nothing more", () => {
    expect(files(/"meetingParts"/)).toEqual(["lib/meetingParts.ts"]);
    expect(importers("meetingParts")).toEqual(["lib/familyMeeting.ts", "meetingParts.ts"]);
    const code = sources["lib/meetingParts.ts"];
    expect([...code.matchAll(/^import (?!type)\{ ([^}]*) \} from "\.\/(\w+)";$/gm)].map(([, names, from]) => [from, names])).toEqual([
      ["chores", "waitsToConfirm"],
      ["familyMeetingRules", "PARTS, type Part"],
      ["meals", "mealsForEveryone"],
      ["meetings", "viewerWith"],
      ["rewards", "waitsToGive"],
      ["shopping", "countToBuy"],
      ["taskAccess", "comingForEveryone, DAYS_AHEAD, lateForEveryone, type AtTable, type TasksAtTable"],
      ["taskRules", "parseTimeZone"],
    ]);
    expect([...code.matchAll(/\bdb\.\w+\("(\w+)"/g)].map(([, table]) => table)).toEqual(Array(3).fill("meetingParts"));
    expect(sources["lib/familyMeeting.ts"]).toContain('import { hasWeek } from "./meetingParts";');
  });

  // What an Agent, the Worker or the Activity would import to get at what was said. A new
  // file here is looked at.
  it("is asked for by these files only", () => {
    expect(importers("meetings")).toEqual(["lib/familyMeeting.ts", "lib/meetingParts.ts", "lib/meetingReminders.ts", "lib/proposals.ts", "mcpMeetings.ts", "meetings.ts", "members.ts", "seed.ts"]);
    // The tool of an Agent gets the one function that reads nothing out, and no other.
    expect([...sources["mcpMeetings.ts"].matchAll(/^import (?!type)\{ ([^}]*) \} from "\.\/lib\/(meetings|familyMeeting\w*|meetingUnderWay)";$/gm)].map(([, names]) => names)).toEqual(["addForAgent"]);
    expect(sources["mcpMeetings.ts"]).not.toMatch(/\bctx\.(db|run\w+)\b/);
    expect(importers("familyMeeting")).toEqual(["familyMeeting.ts", "lib/meetingReminders.ts", "members.ts", "parentsMeeting.ts", "seed.ts", "seedData.ts"]);
    expect(importers("meetingUnderWay")).toEqual(["lib/familyMeeting.ts", "lib/meetingReminders.ts", "lib/meetingTasks.ts", "lib/meetings.ts", "parentsMeeting.ts", "seed.ts"]);
    expect(files(/\b(api|internal)\s*(\.\s*|\[\s*["'`])(meetings|familyMeeting|meetingParts|parentsMeeting)\b/)).toEqual([]);
  });

  // Whoever names no kind gets the Family Meeting, so these are all that can show another one.
  it("names the Parents' Meeting in these files only, and each of its functions does", () => {
    expect(files(/\bPARENTS_KIND\b/)).toEqual(["lib/familyMeeting.ts", "lib/meetingUnderWay.ts", "parentsMeeting.ts", "seed.ts"]);
    const own = sources["parentsMeeting.ts"].split(/^export const /m).slice(1);
    expect(own).toHaveLength(19);
    for (const one of own) expect(one).toMatch(/await getCaller\(ctx\), (args, )?PARENTS_KIND\),$/m);
    // The kind comes from these files, and from no phone.
    expect(sources["parentsMeeting.ts"] + sources["familyMeeting.ts"]).not.toMatch(/\bkind\b\s*[:=]/);
  });

  it("writes nothing into a log, and no word of what was said into a refusal", () => {
    for (const path of ["mcpMeetings.ts", "meetings.ts", "lib/meetings.ts", "lib/meetingRules.ts", "familyMeeting.ts", "parentsMeeting.ts", "lib/familyMeeting.ts", "lib/familyMeetingRules.ts", "lib/meetingUnderWay.ts", "lib/meetingTasks.ts", "meetingParts.ts", "lib/meetingParts.ts", "lib/namesInWords.ts"]) {
      expect([path, /\bconsole\b/.test(sources[path])]).toEqual([path, false]);
      // Each is a text, or the name of one in these files, with nothing in it but a limit.
      const texts = `${sources["lib/meetings.ts"]}\n${sources[path]}`;
      const names = ["PROPOSAL_ANSWERED", "NO_SUCH_TASK", "CAME_OF_PARENTS", ...[...texts.matchAll(/^(?:export )?const ([A-Z_]+) = "[^"$]*";$/gm)].map(([, name]) => name)];
      for (const [, said] of sources[path].matchAll(/new (?:Convex)?Error\((.*?)\);?$/gm)) {
        const plain = names.reduce((text, name) => text.replace(new RegExp(`\\b${name}\\b`, "g"), '"x"'), said.replace(/\$\{MAX_\w+\}/g, ""));
        expect([path, plain]).toEqual([path, expect.stringMatching(/^((viewer\.level === "suggest"|isOn\(meeting\)) \? )?("[^"]*"|`[^`$]*`)( : "[^"]*")?$/)]);
      }
    }
  });
});
