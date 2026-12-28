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
import type * as exercises from "../exercises.js";
import type * as family from "../family.js";
import type * as familyMeeting from "../familyMeeting.js";
import type * as health from "../health.js";
import type * as healthShares from "../healthShares.js";
import type * as http from "../http.js";
import type * as imports from "../imports.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_accessRules from "../lib/accessRules.js";
import type * as lib_activity from "../lib/activity.js";
import type * as lib_agentTalk from "../lib/agentTalk.js";
import type * as lib_agentToken from "../lib/agentToken.js";
import type * as lib_agentUse from "../lib/agentUse.js";
import type * as lib_aiWorkRules from "../lib/aiWorkRules.js";
import type * as lib_aisleWords from "../lib/aisleWords.js";
import type * as lib_aisles from "../lib/aisles.js";
import type * as lib_calendarAccess from "../lib/calendarAccess.js";
import type * as lib_calendarCopy from "../lib/calendarCopy.js";
import type * as lib_calendarEvents from "../lib/calendarEvents.js";
import type * as lib_calendarRules from "../lib/calendarRules.js";
import type * as lib_chores from "../lib/chores.js";
import type * as lib_documentRules from "../lib/documentRules.js";
import type * as lib_documents from "../lib/documents.js";
import type * as lib_doseReminders from "../lib/doseReminders.js";
import type * as lib_earlierVersions from "../lib/earlierVersions.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_exercises from "../lib/exercises.js";
import type * as lib_familyMeeting from "../lib/familyMeeting.js";
import type * as lib_familyMeetingRules from "../lib/familyMeetingRules.js";
import type * as lib_foodCaller from "../lib/foodCaller.js";
import type * as lib_guestMark from "../lib/guestMark.js";
import type * as lib_healthAccess from "../lib/healthAccess.js";
import type * as lib_healthAsks from "../lib/healthAsks.js";
import type * as lib_healthRules from "../lib/healthRules.js";
import type * as lib_inTime from "../lib/inTime.js";
import type * as lib_mcp from "../lib/mcp.js";
import type * as lib_mcpArgs from "../lib/mcpArgs.js";
import type * as lib_mealRules from "../lib/mealRules.js";
import type * as lib_meals from "../lib/meals.js";
import type * as lib_medicationRules from "../lib/medicationRules.js";
import type * as lib_medications from "../lib/medications.js";
import type * as lib_meetingParts from "../lib/meetingParts.js";
import type * as lib_meetingReminders from "../lib/meetingReminders.js";
import type * as lib_meetingRules from "../lib/meetingRules.js";
import type * as lib_meetingTasks from "../lib/meetingTasks.js";
import type * as lib_meetingUnderWay from "../lib/meetingUnderWay.js";
import type * as lib_meetings from "../lib/meetings.js";
import type * as lib_money from "../lib/money.js";
import type * as lib_namesInWords from "../lib/namesInWords.js";
import type * as lib_noteRules from "../lib/noteRules.js";
import type * as lib_notes from "../lib/notes.js";
import type * as lib_notify from "../lib/notify.js";
import type * as lib_observationRules from "../lib/observationRules.js";
import type * as lib_observations from "../lib/observations.js";
import type * as lib_outsideWorkouts from "../lib/outsideWorkouts.js";
import type * as lib_pageLink from "../lib/pageLink.js";
import type * as lib_parse from "../lib/parse.js";
import type * as lib_points from "../lib/points.js";
import type * as lib_programRules from "../lib/programRules.js";
import type * as lib_programs from "../lib/programs.js";
import type * as lib_projectTemplates from "../lib/projectTemplates.js";
import type * as lib_projects from "../lib/projects.js";
import type * as lib_proposals from "../lib/proposals.js";
import type * as lib_pushConfig from "../lib/pushConfig.js";
import type * as lib_readPage from "../lib/readPage.js";
import type * as lib_recipePage from "../lib/recipePage.js";
import type * as lib_recipeRules from "../lib/recipeRules.js";
import type * as lib_recipes from "../lib/recipes.js";
import type * as lib_repeat from "../lib/repeat.js";
import type * as lib_reportValueRules from "../lib/reportValueRules.js";
import type * as lib_reportValues from "../lib/reportValues.js";
import type * as lib_rewards from "../lib/rewards.js";
import type * as lib_sealing from "../lib/sealing.js";
import type * as lib_seen from "../lib/seen.js";
import type * as lib_sha256 from "../lib/sha256.js";
import type * as lib_shareRules from "../lib/shareRules.js";
import type * as lib_shares from "../lib/shares.js";
import type * as lib_shopping from "../lib/shopping.js";
import type * as lib_shoppingRules from "../lib/shoppingRules.js";
import type * as lib_taskAccess from "../lib/taskAccess.js";
import type * as lib_taskChores from "../lib/taskChores.js";
import type * as lib_taskImports from "../lib/taskImports.js";
import type * as lib_taskNotices from "../lib/taskNotices.js";
import type * as lib_taskOrders from "../lib/taskOrders.js";
import type * as lib_taskReminders from "../lib/taskReminders.js";
import type * as lib_taskRepeats from "../lib/taskRepeats.js";
import type * as lib_taskRules from "../lib/taskRules.js";
import type * as lib_taskSeries from "../lib/taskSeries.js";
import type * as lib_tasks from "../lib/tasks.js";
import type * as lib_themes from "../lib/themes.js";
import type * as lib_trainingRules from "../lib/trainingRules.js";
import type * as lib_visitRules from "../lib/visitRules.js";
import type * as lib_visits from "../lib/visits.js";
import type * as lib_workosUsers from "../lib/workosUsers.js";
import type * as lib_workouts from "../lib/workouts.js";
import type * as mcp from "../mcp.js";
import type * as mcpChores from "../mcpChores.js";
import type * as mcpDoor from "../mcpDoor.js";
import type * as mcpFood from "../mcpFood.js";
import type * as mcpMeetings from "../mcpMeetings.js";
import type * as mcpTraining from "../mcpTraining.js";
import type * as meals from "../meals.js";
import type * as meetingParts from "../meetingParts.js";
import type * as meetingReminders from "../meetingReminders.js";
import type * as meetings from "../meetings.js";
import type * as members from "../members.js";
import type * as notes from "../notes.js";
import type * as parentsMeeting from "../parentsMeeting.js";
import type * as programs from "../programs.js";
import type * as projectTemplates from "../projectTemplates.js";
import type * as projects from "../projects.js";
import type * as proposals from "../proposals.js";
import type * as push from "../push.js";
import type * as pushNode from "../pushNode.js";
import type * as recipePages from "../recipePages.js";
import type * as recipes from "../recipes.js";
import type * as rewards from "../rewards.js";
import type * as seed from "../seed.js";
import type * as seedData from "../seedData.js";
import type * as seedFiles from "../seedFiles.js";
import type * as shopping from "../shopping.js";
import type * as signInSetup from "../signInSetup.js";
import type * as taskImports from "../taskImports.js";
import type * as taskReminders from "../taskReminders.js";
import type * as tasks from "../tasks.js";
import type * as worker from "../worker.js";
import type * as workouts from "../workouts.js";
import type * as yourAgent from "../yourAgent.js";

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
  exercises: typeof exercises;
  family: typeof family;
  familyMeeting: typeof familyMeeting;
  health: typeof health;
  healthShares: typeof healthShares;
  http: typeof http;
  imports: typeof imports;
  "lib/access": typeof lib_access;
  "lib/accessRules": typeof lib_accessRules;
  "lib/activity": typeof lib_activity;
  "lib/agentTalk": typeof lib_agentTalk;
  "lib/agentToken": typeof lib_agentToken;
  "lib/agentUse": typeof lib_agentUse;
  "lib/aiWorkRules": typeof lib_aiWorkRules;
  "lib/aisleWords": typeof lib_aisleWords;
  "lib/aisles": typeof lib_aisles;
  "lib/calendarAccess": typeof lib_calendarAccess;
  "lib/calendarCopy": typeof lib_calendarCopy;
  "lib/calendarEvents": typeof lib_calendarEvents;
  "lib/calendarRules": typeof lib_calendarRules;
  "lib/chores": typeof lib_chores;
  "lib/documentRules": typeof lib_documentRules;
  "lib/documents": typeof lib_documents;
  "lib/doseReminders": typeof lib_doseReminders;
  "lib/earlierVersions": typeof lib_earlierVersions;
  "lib/email": typeof lib_email;
  "lib/exercises": typeof lib_exercises;
  "lib/familyMeeting": typeof lib_familyMeeting;
  "lib/familyMeetingRules": typeof lib_familyMeetingRules;
  "lib/foodCaller": typeof lib_foodCaller;
  "lib/guestMark": typeof lib_guestMark;
  "lib/healthAccess": typeof lib_healthAccess;
  "lib/healthAsks": typeof lib_healthAsks;
  "lib/healthRules": typeof lib_healthRules;
  "lib/inTime": typeof lib_inTime;
  "lib/mcp": typeof lib_mcp;
  "lib/mcpArgs": typeof lib_mcpArgs;
  "lib/mealRules": typeof lib_mealRules;
  "lib/meals": typeof lib_meals;
  "lib/medicationRules": typeof lib_medicationRules;
  "lib/medications": typeof lib_medications;
  "lib/meetingParts": typeof lib_meetingParts;
  "lib/meetingReminders": typeof lib_meetingReminders;
  "lib/meetingRules": typeof lib_meetingRules;
  "lib/meetingTasks": typeof lib_meetingTasks;
  "lib/meetingUnderWay": typeof lib_meetingUnderWay;
  "lib/meetings": typeof lib_meetings;
  "lib/money": typeof lib_money;
  "lib/namesInWords": typeof lib_namesInWords;
  "lib/noteRules": typeof lib_noteRules;
  "lib/notes": typeof lib_notes;
  "lib/notify": typeof lib_notify;
  "lib/observationRules": typeof lib_observationRules;
  "lib/observations": typeof lib_observations;
  "lib/outsideWorkouts": typeof lib_outsideWorkouts;
  "lib/pageLink": typeof lib_pageLink;
  "lib/parse": typeof lib_parse;
  "lib/points": typeof lib_points;
  "lib/programRules": typeof lib_programRules;
  "lib/programs": typeof lib_programs;
  "lib/projectTemplates": typeof lib_projectTemplates;
  "lib/projects": typeof lib_projects;
  "lib/proposals": typeof lib_proposals;
  "lib/pushConfig": typeof lib_pushConfig;
  "lib/readPage": typeof lib_readPage;
  "lib/recipePage": typeof lib_recipePage;
  "lib/recipeRules": typeof lib_recipeRules;
  "lib/recipes": typeof lib_recipes;
  "lib/repeat": typeof lib_repeat;
  "lib/reportValueRules": typeof lib_reportValueRules;
  "lib/reportValues": typeof lib_reportValues;
  "lib/rewards": typeof lib_rewards;
  "lib/sealing": typeof lib_sealing;
  "lib/seen": typeof lib_seen;
  "lib/sha256": typeof lib_sha256;
  "lib/shareRules": typeof lib_shareRules;
  "lib/shares": typeof lib_shares;
  "lib/shopping": typeof lib_shopping;
  "lib/shoppingRules": typeof lib_shoppingRules;
  "lib/taskAccess": typeof lib_taskAccess;
  "lib/taskChores": typeof lib_taskChores;
  "lib/taskImports": typeof lib_taskImports;
  "lib/taskNotices": typeof lib_taskNotices;
  "lib/taskOrders": typeof lib_taskOrders;
  "lib/taskReminders": typeof lib_taskReminders;
  "lib/taskRepeats": typeof lib_taskRepeats;
  "lib/taskRules": typeof lib_taskRules;
  "lib/taskSeries": typeof lib_taskSeries;
  "lib/tasks": typeof lib_tasks;
  "lib/themes": typeof lib_themes;
  "lib/trainingRules": typeof lib_trainingRules;
  "lib/visitRules": typeof lib_visitRules;
  "lib/visits": typeof lib_visits;
  "lib/workosUsers": typeof lib_workosUsers;
  "lib/workouts": typeof lib_workouts;
  mcp: typeof mcp;
  mcpChores: typeof mcpChores;
  mcpDoor: typeof mcpDoor;
  mcpFood: typeof mcpFood;
  mcpMeetings: typeof mcpMeetings;
  mcpTraining: typeof mcpTraining;
  meals: typeof meals;
  meetingParts: typeof meetingParts;
  meetingReminders: typeof meetingReminders;
  meetings: typeof meetings;
  members: typeof members;
  notes: typeof notes;
  parentsMeeting: typeof parentsMeeting;
  programs: typeof programs;
  projectTemplates: typeof projectTemplates;
  projects: typeof projects;
  proposals: typeof proposals;
  push: typeof push;
  pushNode: typeof pushNode;
  recipePages: typeof recipePages;
  recipes: typeof recipes;
  rewards: typeof rewards;
  seed: typeof seed;
  seedData: typeof seedData;
  seedFiles: typeof seedFiles;
  shopping: typeof shopping;
  signInSetup: typeof signInSetup;
  taskImports: typeof taskImports;
  taskReminders: typeof taskReminders;
  tasks: typeof tasks;
  worker: typeof worker;
  workouts: typeof workouts;
  yourAgent: typeof yourAgent;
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
