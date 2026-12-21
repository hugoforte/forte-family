// The Tonal Connector: brings a Member's Tonal workouts in as Workouts. The
// password is used once, on the Connect page, for a refresh token; that is
// what is kept, and each poll trades it for a fresh id token (and a new
// refresh token when Tonal rotates it). A password sign-in per poll would
// make Tonal's Auth0 drop the Member's phone and trainer sessions, since it
// keeps few refresh tokens per user and app.
import type { Connector, Polled } from "../types";
import { activities, movements, PAGE, refresh, signIn, userId, workoutTitle, type TonalActivity } from "./api";
import { workoutFrom } from "./mapping";

// Pages of activities read in one poll, at most: Tonal's newest first, down to the cursor.
const MAX_PAGES = 100;
// How long a poll reads pages, and then asks for titles, at most: an action
// is stopped at 10 minutes, and a stopped one shows no error.
const PAGES_FOR_MS = 5 * 60_000;
const TITLES_FOR_MS = 7 * 60_000;
// Titles asked for at once, each given this long.
const TITLES_AT_ONCE = 5;
const TITLE_TIMEOUT_MS = 10_000;

type Kept = { refreshToken: string; userId: string };

function keptFrom(secret: string): Kept {
  let o: Partial<Kept> | null = null;
  try {
    o = JSON.parse(secret);
  } catch {
    // Reported below.
  }
  if (typeof o?.refreshToken !== "string" || typeof o.userId !== "string") throw new Error("The kept Tonal sign-in is not a refresh token and user id");
  return { refreshToken: o.refreshToken, userId: o.userId };
}

// The oldest `limit` activities done at or after `since` (all when
// undefined), oldest first, and whether there are newer ones. Pages come
// newest first, so only the oldest read so far are kept whole: a long
// history is read, never held. Pages out of order, or that do not move on,
// are a fault rather than a quiet stop.
export async function activitiesSince(
  idToken: string,
  user: string,
  since: number | undefined,
  limit: number,
  until = Date.now() + PAGES_FOR_MS,
  takenAtSince: ReadonlySet<string> = new Set(),
): Promise<{ taken: TonalActivity[]; more: boolean }> {
  const seen = new Set<string>();
  // Newest first: the oldest `limit` read so far.
  const oldest: TonalActivity[] = [];
  let newer = 0;
  let last = Infinity;
  for (let page = 0; ; page += 1) {
    if (Date.now() > until) throw new Error(`Reading Tonal's activities took more than ${PAGES_FOR_MS / 60_000} minutes`);
    const found = await activities(idToken, user, page * PAGE);
    // The page past the cap is read only to see the list ends there.
    if (page >= MAX_PAGES && found.length > 0) throw new Error(`More than ${MAX_PAGES * PAGE} Tonal activities to read in one poll`);
    let readable = 0;
    let fresh = 0;
    let older = false;
    for (const a of found) {
      const at = Date.parse(a?.beginTime);
      if (!a?.id || !Number.isFinite(at)) continue;
      readable += 1;
      if (seen.has(a.id)) continue;
      if (at > last) throw new Error("Tonal's workout activities did not come newest first");
      last = at;
      seen.add(a.id);
      fresh += 1;
      if (since !== undefined && at < since) {
        older = true;
        continue;
      }
      // Deleted, (never seen so far) still going, or brought in by the poll
      // that set the cursor.
      if (a.deletedAt || a.completed === false || (at === since && takenAtSince.has(a.id))) continue;
      newer += 1;
      oldest.push(a);
      if (oldest.length > limit) oldest.shift();
    }
    if (found.length > 0 && readable === 0) throw new Error("None of a page of Tonal's workout activities had an id and a start time");
    if (found.length > 0 && fresh === 0) throw new Error("Tonal's workout activity pages did not move on");
    if (older || found.length < PAGE) break;
  }
  return { taken: oldest.reverse(), more: newer > limit };
}

// The cursor after the activities taken, oldest first: the last one's start
// time and every id taken at that time, this poll's and, at the same time, the
// last cursor's.
function cursorAfter(taken: TonalActivity[], since: number | undefined, takenAtSince: ReadonlySet<string>): string {
  const last = taken[taken.length - 1].beginTime;
  const at = Date.parse(last);
  const ids = new Set(at === since ? takenAtSince : []);
  for (const a of taken) if (Date.parse(a.beginTime) === at) ids.add(a.id);
  return `${last}|${[...ids].join(",")}`;
}

// Titles for the workouts, a few at a time, until `until`. A title is a
// label: one Tonal will not give in time is no reason to fail.
async function titlesFor(idToken: string, workoutIds: string[], until: number): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const queue = [...workoutIds];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined && Date.now() < until; id = queue.shift()) {
      const title = await workoutTitle(idToken, id, TITLE_TIMEOUT_MS).catch(() => undefined);
      if (title) titles.set(id, title);
    }
  };
  await Promise.all(Array.from({ length: TITLES_AT_ONCE }, worker));
  return titles;
}

export const tonal: Connector = {
  id: "tonal",
  name: "Tonal",
  area: "training",
  signIn: {
    kind: "password",
    fields: [
      { name: "email", label: "Tonal email", secret: false },
      { name: "password", label: "Tonal password", secret: true },
    ],
  },
  arrives: { kind: "poll", everyMinutes: 60 },

  connect: async (fields) => {
    const email = fields.email.trim();
    const tokens = await signIn(email, fields.password);
    const kept: Kept = { refreshToken: tokens.refreshToken!, userId: await userId(tokens.idToken) };
    return { account: email, secret: JSON.stringify(kept) };
  },

  // The cursor is the start time of the last activity brought in and the ids
  // of those brought in at that time ("<time>|<id>,<id>"). Activities at that
  // time are read again and only those not in it taken, so one the Member
  // deleted in ForteFamily is not brought back.
  poll: async (secret, cursor, limit, keep): Promise<Polled> => {
    const started = Date.now();
    const kept = keptFrom(secret);
    const [time, ids] = cursor === undefined ? [] : cursor.split("|", 2);
    const since = time === undefined ? undefined : Date.parse(time);
    if (since !== undefined && !Number.isFinite(since)) throw new Error(`The Tonal cursor ${cursor} is not a time`);
    const takenAtSince = new Set(ids ? ids.split(",") : []);
    const tokens = await refresh(kept.refreshToken);
    if (tokens.refreshToken !== undefined && tokens.refreshToken !== kept.refreshToken) {
      await keep(JSON.stringify({ ...kept, refreshToken: tokens.refreshToken }));
    }
    const { taken, more } = await activitiesSince(tokens.idToken, kept.userId, since, limit, started + PAGES_FOR_MS, takenAtSince);
    const withSets = taken.filter((a) => (a.workoutSetActivity ?? []).length > 0);
    const known = withSets.length ? new Map((await movements(tokens.idToken)).map((m) => [m.id, m])) : new Map();
    const workoutIds = [...new Set(withSets.map((a) => a.workoutId).filter((id): id is string => !!id))];
    const titles = await titlesFor(tokens.idToken, workoutIds, started + TITLES_FOR_MS);
    const workouts = withSets.flatMap((a) => workoutFrom(a, known, a.workoutId ? titles.get(a.workoutId) : undefined) ?? []);
    return { workouts, cursor: taken.length ? cursorAfter(taken, since, takenAtSince) : cursor, more };
  },
};
