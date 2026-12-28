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
  it("is lib/calendarAccess.ts to read and lib/calendarCopy.ts to write: no other file names one, but the schema", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["calendar.ts", "mcp.ts", "worker.ts", "lib/calendarRules.ts", "connectors/index.ts"]));
    expect(Object.keys(sources).filter((path) => namesCalendar(sources[path])).sort()).toEqual(["lib/calendarAccess.ts", "lib/calendarCopy.ts", "schema.ts"]);
  });

  it("changes nothing where it reads", () => {
    expect(sources["lib/calendarAccess.ts"]).not.toMatch(/\.\s*(insert|patch|replace|delete)\(/);
  });

  // What an Agent, the Worker, a Proposal or the Activity would import to get at
  // an Event. A new file here is looked at.
  it("is asked for by these files only", () => {
    const importers = (name: string) => Object.keys(sources).filter((path) => new RegExp(`from "(\\./|\\.\\./)*(lib/)?${name}"`).test(sources[path]));
    expect(importers("calendarAccess")).toEqual(["calendar.ts"]);
    expect(importers("calendarCopy").sort()).toEqual(["calendarSync.ts", "connections.ts", "members.ts", "seed.ts"]);
    expect(importers("calendarEvents").sort()).toEqual(["calendarSync.ts", "lib/calendarCopy.ts"]);
    expect([...importers("calendar"), ...importers("calendarSync")]).toEqual([]);
    const calls = Object.keys(sources).filter((path) => /\b(api|internal)\s*\.\s*(calendar|calendarSync)\b/.test(sources[path]));
    expect(calls.sort()).toEqual(["calendarSync.ts", "lib/calendarCopy.ts"]);
  });

  // The core works with any service, and only a Connector knows one.
  it("names no service on the way from a Connector to the copy", () => {
    const core = Object.keys(sources).filter((path) => /^(lib\/)?calendar/.test(path));
    expect(core).toContain("calendarSync.ts");
    for (const path of [...core, "connectors/types.ts"]) expect([path, /google|ical|caldav|etag|outlook/i.exec(sources[path])?.[0]]).toEqual([path, undefined]);
  });

  it("sends a request from one file of a Connector only, and nothing but a GET", () => {
    const files = Object.keys(sources).filter((path) => /^(lib\/)?calendar|^connectors\/(index|types|\w*Calendar)/.test(path) && !/\/test\.\w+\.ts$/.test(path));
    expect(files).toEqual(expect.arrayContaining(["connectors/pretendCalendar/index.ts", "connectors/googleCalendar/index.ts", "connectors/googleCalendar/mapping.ts"]));
    const senders = files.filter((path) => /\bfetch\b|"use node"|XMLHttpRequest|WebSocket/.test(sources[path]));
    expect(senders).toEqual(["connectors/googleCalendar/api.ts"]);
    expect(sources[senders[0]].match(/\bfetch\b|"use node"|XMLHttpRequest|WebSocket|method: .\w+/g)).toEqual(["fetch", 'method: "GET']);
  });

  it("knows every table of the Calendar", () => {
    expect(Object.keys(schema.tables).filter((table) => /calendar|event/i.test(table)).sort()).toEqual([...CALENDAR_TABLES].sort());
  });
});
