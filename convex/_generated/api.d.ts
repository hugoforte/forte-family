/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as activity from "../activity.js";
import type * as backups from "../backups.js";
import type * as family from "../family.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_accessRules from "../lib/accessRules.js";
import type * as lib_activity from "../lib/activity.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_proposals from "../lib/proposals.js";
import type * as members from "../members.js";
import type * as proposals from "../proposals.js";
import type * as seed from "../seed.js";
import type * as seedData from "../seedData.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  activity: typeof activity;
  backups: typeof backups;
  family: typeof family;
  "lib/access": typeof lib_access;
  "lib/accessRules": typeof lib_accessRules;
  "lib/activity": typeof lib_activity;
  "lib/email": typeof lib_email;
  "lib/proposals": typeof lib_proposals;
  members: typeof members;
  proposals: typeof proposals;
  seed: typeof seed;
  seedData: typeof seedData;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
