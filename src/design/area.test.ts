import { describe, expect, it } from "vitest";
import { areaOf } from "./area";

describe("the Area a page is marked with", () => {
  it.each([
    ["/", "home"],
    ["/chores", "chores"],
    ["/chores/rewards", "chores"],
    ["/training/connections", "training"],
    ["/health", "health"],
    ["/health/add", "health"],
    ["/calendar", "calendar"],
    ["/calendar/event/e1", "calendar"],
    ["/tasks", "tasks"],
    ["/tasks/task/t1", "tasks"],
    ["/food/shopping", "food"],
    ["/food/paste", "food"],
    ["/meetings", "meetings"],
    ["/meetings/day", "meetings"],
    ["/notes", "notes"],
    ["/notes/n1", "notes"],
    ["/proposals", "proposals"],
    ["/family", "family"],
    ["/access", "access"],
    ["/activity", "activity"],
    ["/notifications", "notifications"],
    ["/theme", "theme"],
    ["/more", "more"],
    // The router opens this spelling too.
    ["/Chores/", "chores"],
    ["/choresome", "more"],
    ["/no-such-page", "more"],
  ])("%s is %s", (path, area) => {
    expect(areaOf(path)).toBe(area);
  });
});
