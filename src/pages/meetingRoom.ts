import { createContext, useContext } from "react";
import { matchPath, useLocation } from "react-router-dom";
import { api } from "../../convex/_generated/api";
import type { Place } from "./doseChanges";

// Which Meeting the parts of these pages are about: the Family Meeting, or the Parents'
// Meeting (ADR-0023). They are the same parts, and ask the functions of their room.
//
// All pages of the Parents' Meeting have one address. The browser remembers addresses for
// whoever uses it next, and this one says neither that a Meeting is under way nor that there
// ever was one. Which page it is stands in the state of the address, which goes with its tab.

export const MEETING_NOW_PATH = "/meetings/now";
export const pastPath = (id: string): string => `/meetings/past/${id}`;
export const PARENTS_PATH = "/meetings/parents";
const parentsPlace = (at: string): Place => ({ pathname: PARENTS_PATH, state: { at } });

// The page of the Meeting that is under way, or of one that is over.
export type MeetingPage = "now" | "past";
export type RoomKind = "family" | "parents";
export type Room = {
  kind: RoomKind;
  isParents: boolean;
  calls: typeof api.familyMeeting;
  name: string;
  now: Place;
  past: (id: string) => Place;
  // Where a Meeting of this kind is started, and those that are over are listed.
  home: Place;
};

export const ROOMS: Record<RoomKind, Room> = {
  family: { kind: "family", isParents: false, calls: api.familyMeeting, name: "Family Meeting", now: { pathname: MEETING_NOW_PATH }, past: (id) => ({ pathname: pastPath(id) }), home: { pathname: "/meetings" } },
  parents: { kind: "parents", isParents: true, calls: api.parentsMeeting, name: "Parents' Meeting", now: parentsPlace("now"), past: parentsPlace, home: { pathname: PARENTS_PATH } },
};
export const placeOf = ({ now, past }: Room, page: MeetingPage, meeting: string): Place => (page === "now" ? now : past(meeting));

// Whatever names no room is about the Family Meeting.
const Context = createContext<Room>(ROOMS.family);
export const RoomProvider = Context.Provider;
export const useRoom = (): Room => useContext(Context);
export const useCalls = (): Room["calls"] => useRoom().calls;
// What a Link takes to lead there. To the address that is open already a Link else puts the
// new page in the place of the one before it, and a step back would leave the room.
export const linkTo = ({ pathname, state }: Place) => ({ to: pathname, state, replace: false });

// "now", the id of a Meeting that is over, and nothing for the first page.
export function parentsPageOf(state: unknown): string | undefined {
  const at = (state as { at?: unknown } | null | undefined)?.at;
  return typeof at === "string" && /^\w+$/.test(at) ? at : undefined;
}
export function useMeetingPage(): MeetingPage {
  const { isParents } = useRoom();
  const { pathname, state } = useLocation();
  return (isParents ? parentsPageOf(state) === "now" : matchPath(MEETING_NOW_PATH, pathname) !== null) ? "now" : "past";
}
// The page of the Family Meeting that another page was opened from, by the state of its address.
export function meetingOf(state: unknown): string | undefined {
  const meeting = (state as { meeting?: unknown } | null | undefined)?.meeting;
  return typeof meeting === "string" && /^\/meetings(\/now|\/past\/\w+)?$/.test(meeting) ? meeting : undefined;
}
// The Meal Plan that was opened from a Meeting hands that on to a page of its own, and gets it
// back from there: the way from a day is to the plan, and from the plan to the Meeting.
export function throughPlan(state: unknown): { throughPlan?: string } {
  const meeting = meetingOf(state);
  return meeting === undefined ? {} : { throughPlan: meeting };
}
export function backToPlan(state: unknown): { meeting: string } | undefined {
  const meeting = meetingOf({ meeting: (state as { throughPlan?: unknown } | null | undefined)?.throughPlan });
  return meeting === undefined ? undefined : { meeting };
}
// Whoever planned a dinner from the page of the agenda finds the days open there again.
export const SHOWS_WEEK = { showsWeek: true };
export const showsWeek = (state: unknown): boolean => (state as { showsWeek?: unknown } | null | undefined)?.showsWeek === true;
// What a page hands on to one that is opened from it, for the way back (AppShell.tsx).
export function useWayBack(): { meeting: string; at?: string } {
  const { isParents } = useRoom();
  const { pathname, state } = useLocation();
  const at = isParents ? parentsPageOf(state) : undefined;
  return { meeting: isParents ? PARENTS_PATH : pathname, ...(at && { at }) };
}
