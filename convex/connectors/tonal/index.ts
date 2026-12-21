// The Tonal Connector: brings a Member's Tonal workouts in as Workouts. The
// password is used once, on the Connect page, for a refresh token; that is
// what is kept, and each poll trades it for a fresh id token. A password
// sign-in per poll would make Tonal's Auth0 drop the Member's phone and
// trainer sessions, since it keeps few refresh tokens per user and app.
import type { Connector, Polled } from "../types";
import { activities, movements, PAGE, refresh, signIn, userId, workoutTitle, type TonalActivity } from "./api";
import { workoutFrom } from "./mapping";

// Pages of activities read in one poll, at most: Tonal's newest first, down to the cursor.
const MAX_PAGES = 100;
// Workout titles asked for in one poll, at most; the rest keep their kind's name.
const MAX_TITLES = 25;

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

// The activities done at or after `since` (all when undefined), oldest first.
async function activitiesSince(idToken: string, user: string, since: number | undefined): Promise<TonalActivity[]> {
  const byId = new Map<string, TonalActivity>();
  for (let page = 0; ; page += 1) {
    if (page >= MAX_PAGES) throw new Error(`More than ${MAX_PAGES * PAGE} Tonal activities to read in one poll`);
    const found = await activities(idToken, user, page * PAGE);
    let older = false;
    for (const a of found) {
      const at = Date.parse(a?.beginTime);
      if (!a?.id || !Number.isFinite(at) || a.deletedAt) continue;
      if (since !== undefined && at < since) older = true;
      else byId.set(a.id, a);
    }
    if (older || found.length < PAGE) break;
  }
  return [...byId.values()].sort((a, b) => Date.parse(a.beginTime) - Date.parse(b.beginTime) || a.id.localeCompare(b.id));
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

  // The cursor is the start time of the last activity brought in. Activities
  // at that time are read again, and the core skips those it has.
  poll: async (secret, cursor, limit): Promise<Polled> => {
    const kept = keptFrom(secret);
    const since = cursor === undefined ? undefined : Date.parse(cursor);
    if (since !== undefined && !Number.isFinite(since)) throw new Error(`The Tonal cursor ${cursor} is not a time`);
    const tokens = await refresh(kept.refreshToken);
    const rotated = tokens.refreshToken !== undefined && tokens.refreshToken !== kept.refreshToken;
    const newer = await activitiesSince(tokens.idToken, kept.userId, since);
    const taken = newer.slice(0, limit);
    const withSets = taken.filter((a) => (a.workoutSetActivity ?? []).length > 0);
    const known = withSets.length ? new Map((await movements(tokens.idToken)).map((m) => [m.id, m])) : new Map();
    // A title is a label: one Tonal will not give is no reason to fail.
    const titles = new Map<string, string>();
    for (const workoutId of [...new Set(withSets.map((a) => a.workoutId).filter((id): id is string => !!id))].slice(0, MAX_TITLES)) {
      const title = await workoutTitle(tokens.idToken, workoutId).catch(() => undefined);
      if (title) titles.set(workoutId, title);
    }
    const workouts = withSets.flatMap((a) => workoutFrom(a, known, a.workoutId ? titles.get(a.workoutId) : undefined) ?? []);
    return {
      workouts,
      cursor: taken.length ? taken[taken.length - 1].beginTime : cursor,
      more: newer.length > limit,
      ...(rotated ? { secret: JSON.stringify({ ...kept, refreshToken: tokens.refreshToken }) } : {}),
    };
  },
};
