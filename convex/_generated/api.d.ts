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
import type * as aiWork from "../aiWork.js";
import type * as backups from "../backups.js";
import type * as calendar from "../calendar.js";
import type * as calendarSync from "../calendarSync.js";
import type * as calendarWrites from "../calendarWrites.js";
import type * as chores from "../chores.js";
import type * as connections from "../connections.js";
import type * as connectors_googleCalendar_api from "../connectors/googleCalendar/api.js";
import type * as connectors_googleCalendar_index from "../connectors/googleCalendar/index.js";
import type * as connectors_googleCalendar_mapping from "../connectors/googleCalendar/mapping.js";
import type * as connectors_index from "../connectors/index.js";
import type * as connectors_pretendCalendar_index from "../connectors/pretendCalendar/index.js";
import type * as connectors_tonal_api from "../connectors/tonal/api.js";
import type * as connectors_tonal_index from "../connectors/tonal/index.js";
import type * as connectors_tonal_mapping from "../connectors/tonal/mapping.js";
import type * as connectors_types from "../connectors/types.js";
import type * as crons from "../crons.js";
import type * as doseReminders from "../doseReminders.js";
import type * as eventReminders from "../eventReminders.js";
import type * as exercises from "../exercises.js";
import type * as family from "../family.js";
import type * as health from "../health.js";
import type * as healthShares from "../healthShares.js";
import type * as http from "../http.js";
import type * as imports from "../imports.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_accessRules from "../lib/accessRules.js";
import type * as lib_activity from "../lib/activity.js";
import type * as lib_agentToken from "../lib/agentToken.js";
import type * as lib_aiWorkRules from "../lib/aiWorkRules.js";
import type * as lib_calendarAccess from "../lib/calendarAccess.js";
import type * as lib_calendarAsks from "../lib/calendarAsks.js";
import type * as lib_calendarChanges from "../lib/calendarChanges.js";
import type * as lib_calendarCopy from "../lib/calendarCopy.js";
import type * as lib_calendarEvents from "../lib/calendarEvents.js";
import type * as lib_calendarRules from "../lib/calendarRules.js";
import type * as lib_chores from "../lib/chores.js";
import type * as lib_documentRules from "../lib/documentRules.js";
import type * as lib_documents from "../lib/documents.js";
import type * as lib_doseReminders from "../lib/doseReminders.js";
import type * as lib_earlierVersions from "../lib/earlierVersions.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_eventReminders from "../lib/eventReminders.js";
import type * as lib_exercises from "../lib/exercises.js";
import type * as lib_guestMark from "../lib/guestMark.js";
import type * as lib_healthAccess from "../lib/healthAccess.js";
import type * as lib_healthAsks from "../lib/healthAsks.js";
import type * as lib_healthRules from "../lib/healthRules.js";
import type * as lib_inTime from "../lib/inTime.js";
import type * as lib_mcp from "../lib/mcp.js";
import type * as lib_mcpArgs from "../lib/mcpArgs.js";
import type * as lib_medicationRules from "../lib/medicationRules.js";
import type * as lib_medications from "../lib/medications.js";
import type * as lib_money from "../lib/money.js";
import type * as lib_notify from "../lib/notify.js";
import type * as lib_observationRules from "../lib/observationRules.js";
import type * as lib_observations from "../lib/observations.js";
import type * as lib_outsideWorkouts from "../lib/outsideWorkouts.js";
import type * as lib_parse from "../lib/parse.js";
import type * as lib_points from "../lib/points.js";
import type * as lib_programRules from "../lib/programRules.js";
import type * as lib_programs from "../lib/programs.js";
import type * as lib_proposals from "../lib/proposals.js";
import type * as lib_pushConfig from "../lib/pushConfig.js";
import type * as lib_repeat from "../lib/repeat.js";
import type * as lib_reportValueRules from "../lib/reportValueRules.js";
import type * as lib_reportValues from "../lib/reportValues.js";
import type * as lib_rewards from "../lib/rewards.js";
import type * as lib_sealing from "../lib/sealing.js";
import type * as lib_sha256 from "../lib/sha256.js";
import type * as lib_shareRules from "../lib/shareRules.js";
import type * as lib_shares from "../lib/shares.js";
import type * as lib_themes from "../lib/themes.js";
import type * as lib_trainingRules from "../lib/trainingRules.js";
import type * as lib_visitRules from "../lib/visitRules.js";
import type * as lib_visits from "../lib/visits.js";
import type * as lib_workosUsers from "../lib/workosUsers.js";
import type * as lib_workouts from "../lib/workouts.js";
import type * as mcp from "../mcp.js";
import type * as mcpChores from "../mcpChores.js";
import type * as mcpTraining from "../mcpTraining.js";
import type * as members from "../members.js";
import type * as programs from "../programs.js";
import type * as proposals from "../proposals.js";
import type * as push from "../push.js";
import type * as pushNode from "../pushNode.js";
import type * as rewards from "../rewards.js";
import type * as seed from "../seed.js";
import type * as seedData from "../seedData.js";
import type * as seedFiles from "../seedFiles.js";
import type * as signInSetup from "../signInSetup.js";
import type * as worker from "../worker.js";
import type * as workouts from "../workouts.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  activity: typeof activity;
  aiWork: typeof aiWork;
  backups: typeof backups;
  calendar: typeof calendar;
  calendarSync: typeof calendarSync;
  calendarWrites: typeof calendarWrites;
  chores: typeof chores;
  connections: typeof connections;
  "connectors/googleCalendar/api": typeof connectors_googleCalendar_api;
  "connectors/googleCalendar/index": typeof connectors_googleCalendar_index;
  "connectors/googleCalendar/mapping": typeof connectors_googleCalendar_mapping;
  "connectors/index": typeof connectors_index;
  "connectors/pretendCalendar/index": typeof connectors_pretendCalendar_index;
  "connectors/tonal/api": typeof connectors_tonal_api;
  "connectors/tonal/index": typeof connectors_tonal_index;
  "connectors/tonal/mapping": typeof connectors_tonal_mapping;
  "connectors/types": typeof connectors_types;
  crons: typeof crons;
  doseReminders: typeof doseReminders;
  eventReminders: typeof eventReminders;
  exercises: typeof exercises;
  family: typeof family;
  health: typeof health;
  healthShares: typeof healthShares;
  http: typeof http;
  imports: typeof imports;
  "lib/access": typeof lib_access;
  "lib/accessRules": typeof lib_accessRules;
  "lib/activity": typeof lib_activity;
  "lib/agentToken": typeof lib_agentToken;
  "lib/aiWorkRules": typeof lib_aiWorkRules;
  "lib/calendarAccess": typeof lib_calendarAccess;
  "lib/calendarAsks": typeof lib_calendarAsks;
  "lib/calendarChanges": typeof lib_calendarChanges;
  "lib/calendarCopy": typeof lib_calendarCopy;
  "lib/calendarEvents": typeof lib_calendarEvents;
  "lib/calendarRules": typeof lib_calendarRules;
  "lib/chores": typeof lib_chores;
  "lib/documentRules": typeof lib_documentRules;
  "lib/documents": typeof lib_documents;
  "lib/doseReminders": typeof lib_doseReminders;
  "lib/earlierVersions": typeof lib_earlierVersions;
  "lib/email": typeof lib_email;
  "lib/eventReminders": typeof lib_eventReminders;
  "lib/exercises": typeof lib_exercises;
  "lib/guestMark": typeof lib_guestMark;
  "lib/healthAccess": typeof lib_healthAccess;
  "lib/healthAsks": typeof lib_healthAsks;
  "lib/healthRules": typeof lib_healthRules;
  "lib/inTime": typeof lib_inTime;
  "lib/mcp": typeof lib_mcp;
  "lib/mcpArgs": typeof lib_mcpArgs;
  "lib/medicationRules": typeof lib_medicationRules;
  "lib/medications": typeof lib_medications;
  "lib/money": typeof lib_money;
  "lib/notify": typeof lib_notify;
  "lib/observationRules": typeof lib_observationRules;
  "lib/observations": typeof lib_observations;
  "lib/outsideWorkouts": typeof lib_outsideWorkouts;
  "lib/parse": typeof lib_parse;
  "lib/points": typeof lib_points;
  "lib/programRules": typeof lib_programRules;
  "lib/programs": typeof lib_programs;
  "lib/proposals": typeof lib_proposals;
  "lib/pushConfig": typeof lib_pushConfig;
  "lib/repeat": typeof lib_repeat;
  "lib/reportValueRules": typeof lib_reportValueRules;
  "lib/reportValues": typeof lib_reportValues;
  "lib/rewards": typeof lib_rewards;
  "lib/sealing": typeof lib_sealing;
  "lib/sha256": typeof lib_sha256;
  "lib/shareRules": typeof lib_shareRules;
  "lib/shares": typeof lib_shares;
  "lib/themes": typeof lib_themes;
  "lib/trainingRules": typeof lib_trainingRules;
  "lib/visitRules": typeof lib_visitRules;
  "lib/visits": typeof lib_visits;
  "lib/workosUsers": typeof lib_workosUsers;
  "lib/workouts": typeof lib_workouts;
  mcp: typeof mcp;
  mcpChores: typeof mcpChores;
  mcpTraining: typeof mcpTraining;
  members: typeof members;
  programs: typeof programs;
  proposals: typeof proposals;
  push: typeof push;
  pushNode: typeof pushNode;
  rewards: typeof rewards;
  seed: typeof seed;
  seedData: typeof seedData;
  seedFiles: typeof seedFiles;
  signInSetup: typeof signInSetup;
  worker: typeof worker;
  workouts: typeof workouts;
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
