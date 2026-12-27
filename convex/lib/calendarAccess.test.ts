// Which files reach the tables of the Calendar. healthAccess.test.ts keeps every
// file from reading a table that it does not name in place, so a name is enough
// to look for here.
import { describe, expect, it } from "vitest";
import schema from "../schema";
import { CALENDAR_TABLES } from "./calendarAccess";

// Every backend file but the tests and Convex's generated code, by its path
// from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const namesCalendar = (text: string) => CALENDAR_TABLES.some((table) => new RegExp(`["'\`]${table}["'\`]`).test(text));

describe("the way to a table of the Calendar", () => {
  it("is lib/calendarAccess.ts to read, lib/calendarCopy.ts to write the copy, lib/calendarChanges.ts for what is asked and lib/calendarHistory.ts to show that, and lib/eventReminders.ts for who is reminded: no other file names one, but the schema", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["calendar.ts", "mcp.ts", "worker.ts", "lib/calendarRules.ts", "connectors/index.ts"]));
    const naming = Object.keys(sources).filter((path) => namesCalendar(sources[path])).sort();
    expect(naming).toEqual(["eventReminders.ts", "lib/calendarAccess.ts", "lib/calendarChanges.ts", "lib/calendarCopy.ts", "lib/calendarHistory.ts", "lib/eventReminders.ts", "pushNode.ts", "schema.ts"]);
    // These take the id of a Reminder, and open nothing by it.
    for (const path of ["eventReminders.ts", "pushNode.ts"]) expect([path, namesCalendar(sources[path].replace('v.id("eventReminders")', "")), /\bdb\b/.test(sources[path])]).toEqual([path, false, false]);
  });

  it("gives a Reminder no Event that lib/calendarAccess.ts did not give", () => {
    const reminders = sources["lib/eventReminders.ts"];
    expect([...new Set(reminders.match(/["'`](calendars|calendarReads|events|eventChanges|calendarSettings|eventReminders)["'`]/g))].sort()).toEqual(['"calendarSettings"', '"eventReminders"']);
    // The words are asked for in one place, at each try, and never handed to a job.
    expect(Object.keys(sources).flatMap((path) => sources[path].match(/internal\.eventReminders\.toTell\b/g) ?? [])).toHaveLength(1);
    expect(reminders.match(/runA(fter|t)\([^;]*;/g)).toEqual(["runAfter(0, internal.pushNode.send, { memberIds: [member._id], eventReminderId });"]);
  });

  it("changes nothing where it reads", () => {
    for (const path of ["lib/calendarAccess.ts", "lib/calendarHistory.ts"]) expect([path, /\.\s*(insert|patch|replace|delete)\(/.exec(sources[path])]).toEqual([path, null]);
  });

  // It has asked nobody which calendars the caller may see.
  it("gives what the app wrote only for a calendar that lib/calendarAccess.ts gave", () => {
    const history = sources["lib/calendarHistory.ts"];
    expect(history.match(/\((["'`])(calendars|calendarReads|events)\1/g)).toBeNull();
    expect(history.match(/await calendarsWithHistory\(ctx, asking\);/g)).toHaveLength(2);
    expect(history.match(/^export async function/gm)).toHaveLength(2);
  });

  // What an Agent, the Worker, a Proposal or the Activity would import to get at
  // an Event. A new file here is looked at.
  it("is asked for by these files only", () => {
    const importers = (name: string) => Object.keys(sources).filter((path) => new RegExp(`from "(\\./|\\.\\./)*(lib/)?${name}"`).test(sources[path]));
    expect(importers("calendarAccess").sort()).toEqual(["calendar.ts", "lib/calendarChanges.ts", "lib/calendarHistory.ts", "lib/calendarWishes.ts", "lib/eventReminders.ts"]);
    expect(importers("eventReminders").sort()).toEqual(["calendar.ts", "eventReminders.ts", "members.ts"]);
    expect(importers("calendarHistory").sort()).toEqual(["calendar.ts", "lib/calendarWishes.ts"]);
    // Who hears of a Proposal about a calendar, and the copy, which empties one.
    expect(importers("calendarWishes").sort()).toEqual(["calendar.ts", "lib/calendarCopy.ts", "lib/proposals.ts", "proposals.ts"]);
    expect(importers("calendarCopy").sort()).toEqual(["calendarSync.ts", "calendarWrites.ts", "connections.ts", "lib/calendarChanges.ts", "members.ts", "seed.ts"]);
    expect(importers("calendarEvents").sort()).toEqual(["calendarSync.ts", "calendarWrites.ts", "lib/calendarAsks.ts", "lib/calendarChanges.ts", "lib/calendarCopy.ts"]);
    expect(importers("calendarRepeats").sort()).toEqual(["connectors/pretendCalendar/index.ts", "connectors/types.ts", "lib/calendarAsks.ts", "lib/calendarChanges.ts", "lib/calendarHistory.ts"]);
    expect(importers("calendarChanges").sort()).toEqual(["calendar.ts", "calendarWrites.ts", "lib/calendarHistory.ts", "lib/calendarWishes.ts", "seed.ts"]);
    expect([...importers("calendar"), ...importers("calendarSync"), ...importers("calendarWrites")]).toEqual([]);
    const calls = (name: string) => Object.keys(sources).filter((path) => new RegExp(`\\b(api|internal)\\s*\\.\\s*${name}\\b`).test(sources[path])).sort();
    expect(calls("(calendar|calendarSync)")).toEqual(["calendarSync.ts", "lib/calendarCopy.ts"]);
    expect(calls("calendarWrites")).toEqual(["calendarWrites.ts", "crons.ts", "lib/calendarChanges.ts"]);
    // No one who uses the app can turn on that it writes to a calendar.
    expect(Object.keys(sources).filter((path) => /\bsetMayWrite\b/.test(sources[path])).sort()).toEqual(["lib/calendarChanges.ts", "seed.ts"]);
    // One function starts the job that asks a service to write.
    expect(Object.keys(sources).flatMap((path) => sources[path].match(/internal\.calendarWrites\.send\b/g) ?? [])).toHaveLength(1);
  });

  // The app carries the day and the time of a Visit to the form of an Event by itself
  // (src/pages/PutOnCalendar.tsx), so the backend has no road from one to the other.
  it("has no road to or from Health", () => {
    const HEALTH = /health|visit|medication|dose|observation|document/i;
    const calendar = Object.keys(sources).filter((path) => /^(lib\/)?(calendar|eventReminders)/.test(path));
    expect(calendar).toEqual(expect.arrayContaining(["calendar.ts", "calendarSync.ts", "calendarWrites.ts", "eventReminders.ts", "lib/calendarAccess.ts", "lib/calendarChanges.ts", "lib/calendarWishes.ts", "lib/eventReminders.ts"]));
    for (const path of calendar) expect([path, HEALTH.exec(sources[path])?.[0]]).toEqual([path, undefined]);
    const health = Object.keys(sources).filter((path) => /^(lib\/)?(health|dose|observation|visit|medication|document|reportValue|share)/.test(path));
    expect(health).toEqual(expect.arrayContaining(["health.ts", "healthShares.ts", "lib/healthAccess.ts", "lib/visits.ts"]));
    for (const path of health) expect([path, /(["'`]\.[./]*|\b(api|internal)\s*\.\s*)(lib\/)?(calendar|event)\w*/.exec(sources[path])?.[0]]).toEqual([path, undefined]);
    // Another file could hand on what it has from Health under a name that says nothing.
    // So these are all the files that the Calendar asks for anything, in whatever way,
    // and a new one is looked at.
    const plain = (file: string) => file.replace(/^[./]*(lib\/)?/, "");
    const asked = calendar.flatMap((path) => [...sources[path].matchAll(/\b(?:from\s*["']|(?:import|require)\s*\(?\s*["'`])([^"'`]+)["'`]/g)].map(([, file]) => plain(file)));
    expect([...new Set(asked)].filter((file) => !/^(calendar\w*|eventReminders)$/.test(file)).sort()).toEqual(
      ["_generated/api", "_generated/dataModel", "_generated/server", "access", "accessRules", "activity", "connectors", "connectors/types", "convex/values", "email", "guestMark", "inTime", "members", "notify", "proposals", "pushConfig", "repeat", "sha256"],
    );
    // Two of them know both Areas. They give the Calendar these names and no more, and
    // nobody asks them for all that they have.
    const taken = (name: string) => {
      const named = calendar.flatMap((path) => [...sources[path].matchAll(/import (?:type )?\{([^}]*)\} from "([^"]+)"/g)].filter(([, , file]) => plain(file) === name));
      expect([name, named.length]).toEqual([name, asked.filter((file) => file === name).length]);
      return [...new Set(named.flatMap(([, names]) => names.split(",").map((one) => one.trim())))].sort();
    };
    expect(taken("members")).toEqual(["MAX_MEMBERS"]);
    expect(taken("proposals")).toEqual(["EMPTIED_ARGS", "MAX_WAITING_PER_PROPOSER", "TOO_LATE", "propose", "type ProposalKind"]);
  });

  // The core works with any service, and only a Connector knows one.
  it("names no service on the way from a Connector to the copy", () => {
    const core = Object.keys(sources).filter((path) => /^(lib\/)?calendar/.test(path));
    expect(core).toContain("calendarSync.ts");
    for (const path of [...core, "connectors/types.ts"]) expect([path, /google|ical|caldav|etag|outlook/i.exec(sources[path])?.[0]]).toEqual([path, undefined]);
  });

  it("sends a request from one file of a Connector only, and never one that puts a whole Event in the place of another", () => {
    const files = Object.keys(sources).filter((path) => /^(lib\/)?calendar|^connectors\/(index|types|\w*Calendar)/.test(path) && !/\/test\.\w+\.ts$/.test(path));
    expect(files).toEqual(expect.arrayContaining(["connectors/pretendCalendar/index.ts", "connectors/googleCalendar/index.ts", "connectors/googleCalendar/mapping.ts"]));
    const senders = files.filter((path) => /\bfetch\b|"use node"|XMLHttpRequest|WebSocket/.test(sources[path]));
    expect(senders).toEqual(["connectors/googleCalendar/api.ts"]);
    expect(sources[senders[0]].match(/\bfetch\b|"use node"|XMLHttpRequest|WebSocket/g)).toEqual(["fetch"]);
    expect([...new Set(sources[senders[0]].match(/"(GET|HEAD|POST|PUT|PATCH|DELETE)"/g))].sort()).toEqual(['"DELETE"', '"GET"', '"PATCH"', '"POST"']);
  });

  it("knows every table of the Calendar", () => {
    expect(Object.keys(schema.tables).filter((table) => /calendar|event/i.test(table)).sort()).toEqual([...CALENDAR_TABLES].sort());
  });
});
