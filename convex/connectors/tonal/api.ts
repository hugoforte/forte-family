// Tonal's private API, as its own apps call it: Auth0 for the sign-in and
// api.tonal.com for the data. Undocumented, so each call checks what came
// back and says what it expected. Weights are pounds per arm of the trainer.
import { ConnectorRefusal } from "../types";

const AUTH_URL = "https://tonal.auth0.com/oauth/token";
// The client id Tonal's own apps sign in with.
const CLIENT_ID = "ERCyexW-xoVG_Yy3RDe-eV4xsOnRHP6L";
const API = "https://api.tonal.com/v6";
const TIMEOUT_MS = 30_000;
// Tonal's largest page of workout activities.
export const PAGE = 100;

export type Tokens = { idToken: string; refreshToken?: string };

export type TonalMovement = {
  id: string;
  name: string;
  countReps?: boolean;
  onMachineInfo?: { accessory?: string; trainerArmsPulledAtSameTime?: boolean } | null;
};

export type TonalSet = {
  movementId: string;
  blockNumber?: number | null;
  repCount?: number | null;
  avgWeight?: number | null;
  baseWeight?: number | null;
  duration?: number | null;
  warmUp?: boolean;
  dropSet?: boolean;
  burnout?: boolean;
};

export type TonalActivity = {
  id: string;
  workoutId?: string | null;
  workoutType?: string | null;
  beginTime: string;
  endTime?: string | null;
  totalDuration?: number | null;
  activeDuration?: number | null;
  timezone?: string | null;
  deletedAt?: string | null;
  completed?: boolean | null;
  workoutSetActivity?: TonalSet[] | null;
};

async function call(url: string, init: RequestInit, what: string, timeoutMs = TIMEOUT_MS): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: kept as text for the error.
  }
  if (!response.ok && response.status !== 401 && response.status !== 403) {
    throw new Error(`Tonal answered ${what} with HTTP ${response.status}`);
  }
  return { status: response.status, body };
}

function tokensFrom(body: unknown, what: string): Tokens {
  const o = body as { id_token?: unknown; refresh_token?: unknown } | null;
  if (typeof o?.id_token !== "string" || !o.id_token) throw new Error(`Tonal's ${what} gave no id_token`);
  return { idToken: o.id_token, ...(typeof o.refresh_token === "string" && o.refresh_token ? { refreshToken: o.refresh_token } : {}) };
}

// Signs in with the Member's email and password, once, on the Connect page;
// what is kept after is the refresh token it gives.
export async function signIn(email: string, password: string): Promise<Tokens> {
  const { status, body } = await call(
    AUTH_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: email, password, client_id: CLIENT_ID, grant_type: "password", scope: "offline_access" }),
    },
    "the sign-in",
  );
  if (status === 401 || status === 403) throw new ConnectorRefusal("Tonal did not accept that email and password");
  const tokens = tokensFrom(body, "sign-in");
  if (!tokens.refreshToken) throw new Error("Tonal's sign-in gave no refresh_token, so the Connection could not sign in again");
  return tokens;
}

// A fresh id token from the kept refresh token, and the new refresh token
// when Tonal rotated it.
export async function refresh(refreshToken: string): Promise<Tokens> {
  const { status, body } = await call(
    AUTH_URL,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: refreshToken }) },
    "the refresh",
  );
  if (status === 401 || status === 403) throw new ConnectorRefusal("Tonal no longer accepts the kept sign-in: disconnect, then connect again");
  return tokensFrom(body, "refresh");
}

// A 401 here means the id token just refreshed was refused: a sign-in
// problem. A 403 is Tonal refusing this data to a signed-in Member, such as
// a lapsed membership, which signing in again would not help.
async function get(path: string, idToken: string, headers: Record<string, string> = {}, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const what = `GET ${path.split("?")[0]}`;
  const { status, body } = await call(`${API}${path}`, { headers: { Authorization: `Bearer ${idToken}`, ...headers } }, what, timeoutMs);
  if (status === 401) throw new ConnectorRefusal("Tonal refused the kept sign-in: disconnect, then connect again");
  if (status === 403) throw new Error(`Tonal answered ${what} with HTTP 403`);
  return body;
}

export async function userId(idToken: string): Promise<string> {
  const body = (await get("/users/userinfo", idToken)) as { id?: unknown } | null;
  if (typeof body?.id !== "string" || !body.id) throw new Error("Tonal's userinfo gave no id");
  return body.id;
}

export async function movements(idToken: string): Promise<TonalMovement[]> {
  const body = await get("/movements", idToken);
  if (!Array.isArray(body)) throw new Error("Tonal's movements were not a list");
  return body as TonalMovement[];
}

// One page of the Member's workout activities, newest first.
export async function activities(idToken: string, user: string, offset: number): Promise<TonalActivity[]> {
  const body = await get(`/users/${encodeURIComponent(user)}/workout-activities`, idToken, { "pg-offset": String(offset), "pg-limit": String(PAGE) });
  if (!Array.isArray(body)) throw new Error("Tonal's workout activities were not a list");
  return body as TonalActivity[];
}

// The title Tonal gives a workout, when it gives one.
export async function workoutTitle(idToken: string, workoutId: string, timeoutMs = TIMEOUT_MS): Promise<string | undefined> {
  const body = (await get(`/workouts/${encodeURIComponent(workoutId)}`, idToken, {}, timeoutMs)) as { title?: unknown } | null;
  return typeof body?.title === "string" && body.title.trim() ? body.title.trim() : undefined;
}
