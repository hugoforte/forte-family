import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "./_generated/server";
import { pretendCalendar } from "./connectors/pretendCalendar";
import { levelFor } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { addCalendar, hasCalendars } from "./lib/calendarCopy";
import { keptFile, parseDocument } from "./lib/documentRules";
import { syncDoseReminder } from "./lib/doseReminders";
import { insertPastMeeting } from "./lib/familyMeeting";
import {
  healthPeople,
  insertMedication,
  insertObservation,
  insertVisit,
  keepDocument,
  openToShare,
  putShares,
  putValues,
  readDocuments,
  readMedications,
  readObservations,
  readShares,
  readVisitsSince,
  storeDocument,
} from "./lib/healthAccess";
import { addWish, isPlanned, planMeal } from "./lib/meals";
import { parseMedication, startedAt } from "./lib/medicationRules";
import { insertAgendaItem, isAgendaEmpty, isDaySet, setDay } from "./lib/meetings";
import { PARENTS_KIND } from "./lib/meetingUnderWay";
import { areThereNotes, insertNote } from "./lib/notes";
import { parseObservation } from "./lib/observationRules";
import { areThereProjects, insertProject } from "./lib/projects";
import { areThereRecipes, insertRecipe } from "./lib/recipes";
import { dayOf } from "./lib/repeat";
import { finishShopping, insertItem, isItemKnown, readList, tickItem } from "./lib/shopping";
import { type AddTask, areThereTasks, insertTask } from "./lib/tasks";
import { parseVisit } from "./lib/visitRules";
import { insertMember } from "./members";
import { DEMO_AGENDA, DEMO_CALENDAR_ZONE, DEMO_CALENDARS, DEMO_FAMILY_NAME, DEMO_ITEMS, DEMO_MEALS, DEMO_MEETING, DEMO_MEMBERS, DEMO_NOTES, DEMO_PAST_MEETING, DEMO_PAST_PARENTS_MEETING, DEMO_PROJECTS, DEMO_RECIPES, DEMO_SHARES, DEMO_WISHES, demoDocuments, demoMedications, demoObservations, demoTasks, demoVisits } from "./seedData";

// Run by `convex deploy --preview-run seed:preview` whenever Vercel builds a
// branch's preview (scripts/ci/deploy.mjs): a made-up Family, with made-up
// Observations, Visits, Medications, reports, calendars, Tasks, Projects,
// Shopping List, Recipes, Meal Plan, Notes, Agenda Items and a past Meeting, whose test accounts the end-to-end
// tests sign in as. Refuses to run unless the deployment's ALLOW_DEMO_SEED is "true", which
// only previews and dev have. On a deployment whose Family has started it only gives the made-up
// Members what they lack of these.
export const preview = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (env.ALLOW_DEMO_SEED !== "true") {
      throw new Error('seed:preview runs only where ALLOW_DEMO_SEED is "true" (previews and dev), never on production');
    }
    const started = (await ctx.db.query("family").first()) !== null;
    if (!started) await ctx.db.insert("family", { name: DEMO_FAMILY_NAME });
    for (const [i, fields] of DEMO_MEMBERS.entries()) {
      if (started) {
        const member = await ctx.db
          .query("members")
          .withIndex("by_email", (q) => q.eq("email", fields.email))
          .unique();
        if (member) await seedHealth(ctx, member, fields.email);
      } else {
        const member = await insertMember(ctx, fields);
        await recordActivity(ctx, i === 0 ? "family.started" : "member.added", undefined, member);
        await seedHealth(ctx, member, fields.email);
      }
    }
    await seedShares(ctx);
    await seedCalendars(ctx);
    await seedTasks(ctx);
    await seedProjects(ctx);
    await seedShopping(ctx);
    await seedRecipes(ctx);
    await seedMeals(ctx);
    await seedMeetings(ctx);
    await seedNotes(ctx);
    return null;
  },
});

const memberOf = async (ctx: MutationCtx, email: string) =>
  await ctx.db
    .query("members")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();

// The made-up calendars, when the app has none, for the Members who are there.
// Their Events come from the pretend Connector, as a real one's do.
async function seedCalendars(ctx: MutationCtx): Promise<void> {
  if (await hasCalendars(ctx)) return;
  const parent = await memberOf(ctx, DEMO_MEMBERS[0].email);
  if (!parent) return;
  for (const { shownTo, owner, ...calendar } of DEMO_CALENDARS) {
    const named = typeof shownTo === "string" ? [] : (await Promise.all(shownTo.map((email) => memberOf(ctx, email)))).flatMap((m) => m?._id ?? []);
    const ownerId = owner && (await memberOf(ctx, owner))?._id;
    if (owner && !ownerId) continue;
    await addCalendar(ctx, {
      ...calendar,
      connectorId: pretendCalendar.id,
      timeZone: DEMO_CALENDAR_ZONE,
      right: "read",
      shownTo: typeof shownTo === "string" ? shownTo : named,
      ...(ownerId && { ownerId }),
      addedById: parent._id,
    });
  }
}

// The made-up Tasks, when there is none, of and for the Members who are there and
// have Access to Tasks.
async function seedTasks(ctx: MutationCtx): Promise<void> {
  if (await areThereTasks(ctx)) return;
  for (const task of demoTasks(Date.now())) await seedTask(ctx, task);
}

// The made-up Projects, when there is none, also in a preview that has Tasks.
async function seedProjects(ctx: MutationCtx): Promise<void> {
  if (await areThereProjects(ctx)) return;
  for (const { owner: ownerEmail, sections, tasks, ...fields } of DEMO_PROJECTS) {
    const owner = await userOfTasks(ctx, ownerEmail);
    if (!owner) continue;
    const project = await insertProject(ctx, owner, { ...fields, sections: sections.map((name) => ({ name })) });
    for (const { section, ...task } of tasks) {
      await seedTask(ctx, { ...task, subtasks: [], shownTo: fields.shownTo, projectId: project._id, ...(section !== undefined && { sectionId: project.sections[section].id }) });
    }
  }
}

// Each of the made-up Items that the app does not know, by the Members who are
// there and may put something on the list. So one that is new in the seed also
// comes to a Family that started before it, as the twin's did.
async function seedShopping(ctx: MutationCtx): Promise<void> {
  for (const { addedBy, got, bought = 0, ...fields } of DEMO_ITEMS) {
    if (await isItemKnown(ctx, fields.name)) continue;
    const member = await memberOf(ctx, addedBy);
    if (!member || (await levelFor(ctx, { kind: "member", member }, "food")) !== "act") continue;
    const caller = { kind: "member", member } as const;
    const get = async () => {
      const { _id: itemId, version } = (await readList(ctx, caller)).open.at(-1)!;
      await tickItem(ctx, caller, { itemId, version, got: true });
      return itemId;
    };
    for (let i = 0; i < bought; i++) {
      await insertItem(ctx, caller, fields);
      await finishShopping(ctx, caller, [await get()]);
    }
    if (bought > 0) continue;
    await insertItem(ctx, caller, fields);
    if (got) await get();
  }
}

// The made-up Recipes, when there is none, also in a preview that has a Shopping List.
async function seedRecipes(ctx: MutationCtx): Promise<void> {
  if (await areThereRecipes(ctx)) return;
  for (const { addedBy, ...fields } of DEMO_RECIPES) {
    const member = await memberOf(ctx, addedBy);
    if (!member || (await levelFor(ctx, { kind: "member", member }, "food")) !== "act") continue;
    await insertRecipe(ctx, { kind: "member", member }, fields);
  }
}

// The made-up Wishes, and the Meals from today on where none is planned, so that the twin,
// whose Family gets older, has a dinner tonight too. Some have the name of a Recipe.
async function seedMeals(ctx: MutationCtx): Promise<void> {
  const today = dayOf(Date.now(), "UTC");
  const callerOf = async (email: string) => {
    const member = await memberOf(ctx, email);
    return member && (await levelFor(ctx, { kind: "member", member }, "food")) === "act" ? ({ kind: "member", member } as const) : null;
  };
  for (const { plannedBy, inDays, slot = "dinner", words, servings } of DEMO_MEALS) {
    const [caller, day] = [await callerOf(plannedBy), today + inDays];
    if (caller && !(await isPlanned(ctx, { day, slot }))) await planMeal(ctx, caller, { day, slot, food: { kind: "words", words }, who: { servings } });
  }
  for (const { by, words } of DEMO_WISHES) {
    const caller = await callerOf(by);
    if (caller) await addWish(ctx, caller, { kind: "words", words });
  }
}

// The made-up agenda, when nothing is on it, by the Members who are there and may put
// something on it, the day of the Meeting, when there is none, and a Meeting of each kind that is over.
async function seedMeetings(ctx: MutationCtx): Promise<void> {
  if (await isAgendaEmpty(ctx)) {
    for (const { addedBy, ...fields } of DEMO_AGENDA) {
      const member = await memberOf(ctx, addedBy);
      if (!member || (await levelFor(ctx, { kind: "member", member }, "meetings")) !== "act") continue;
      await insertAgendaItem(ctx, { kind: "member", member }, fields);
    }
  }
  const parent = await memberOf(ctx, DEMO_MEMBERS[0].email);
  if (parent?.role !== "parent") return;
  if (!(await isDaySet(ctx))) await setDay(ctx, { kind: "member", member: parent }, { ...DEMO_MEETING, version: 0 });
  const minute = 60_000;
  const aWeekAgo = Date.now() - 7 * 24 * 60 * minute;
  const times = { startedAt: aWeekAgo, endedAt: aWeekAgo + 30 * minute };
  await insertPastMeeting(ctx, parent._id, { ...DEMO_PAST_MEETING, ...times });
  await insertPastMeeting(ctx, parent._id, { ...DEMO_PAST_PARENTS_MEETING, ...times }, PARENTS_KIND);
}

// The made-up Notes, when there is none, of the Members who are there and may write one.
async function seedNotes(ctx: MutationCtx): Promise<void> {
  if (await areThereNotes(ctx)) return;
  for (const [i, { owner, ...fields }] of DEMO_NOTES.entries()) {
    const member = await memberOf(ctx, owner);
    if (!member || (await levelFor(ctx, { kind: "member", member }, "notes")) !== "act") continue;
    await insertNote(ctx, member, { ...fields, key: `seed-${i}` });
  }
}

async function userOfTasks(ctx: MutationCtx, email: string) {
  const member = await memberOf(ctx, email);
  return member && (await levelFor(ctx, { kind: "member", member }, "tasks")) !== "off" ? member : null;
}

async function seedTask(ctx: MutationCtx, { owner: ownerEmail, for: assigneeEmail, ...task }: AddTask & { owner: string; for?: string }): Promise<void> {
  const [owner, assignee] = [await userOfTasks(ctx, ownerEmail), assigneeEmail && (await userOfTasks(ctx, assigneeEmail))];
  if (owner && assignee !== null) await insertTask(ctx, owner, { ...task, ...(assignee && { assigneeId: assignee._id }) });
}

// How long a made-up Member has taken their Medications.
const TAKEN_FOR = 30 * 24 * 60 * 60 * 1000;

// A made-up Member's Observations, Visits, Medications and Health Documents with their values,
// each as if they had added it themselves. None of a kind for one who has some of it, and none at
// all for one whose Access to Health was turned Off.
async function seedHealth(ctx: MutationCtx, member: Doc<"members">, email: (typeof DEMO_MEMBERS)[number]["email"]): Promise<void> {
  const caller = { kind: "member", member } as const;
  if ((await healthPeople(ctx, caller)).length === 0) return;
  const now = Date.now();
  const { page } = await readObservations(ctx, caller, member._id, undefined, { numItems: 1, cursor: null });
  if (page.length === 0) {
    for (const { kind, ...typed } of demoObservations(email, now)) {
      await insertObservation(ctx, caller, member._id, { kind, ...parseObservation(kind, typed) });
    }
  }
  if ((await readVisitsSince(ctx, caller, member._id, 0, 1)).length === 0) {
    for (const typed of demoVisits(email, now)) await insertVisit(ctx, caller, member._id, parseVisit(typed));
  }
  const { taken, stopped } = await readMedications(ctx, caller, member._id, 0);
  if (taken.length + stopped.length === 0) {
    for (const typed of demoMedications(email, now)) {
      const { name, remind, ...timing } = parseMedication(typed);
      const { medicationId } = await insertMedication(ctx, caller, member._id, { name, schedules: startedAt([], timing, now - TAKEN_FOR) });
      await syncDoseReminder(ctx, medicationId, remind);
    }
  }
  if ((await readDocuments(ctx, caller, member._id)).length === 0) {
    for (const { file, values, ...typed } of demoDocuments(email, now)) {
      const { documentId, version } = await storeDocument(ctx, caller, member._id, parseDocument(typed), keptFile(file));
      await keepDocument(ctx, caller, documentId, version);
      await putValues(ctx, caller, documentId, values);
    }
  }
}

// What the made-up Members share, for each who shares nothing yet, with those
// who are there and have Access to Health. A Child's has a Parent's yes.
async function seedShares(ctx: MutationCtx): Promise<void> {
  const parent = await memberOf(ctx, DEMO_MEMBERS[0].email);
  for (const demo of DEMO_SHARES) {
    const [owner, other] = [await memberOf(ctx, demo.owner), await memberOf(ctx, demo.with)];
    if (!parent || !owner || !other) continue;
    const caller = { kind: "member", member: owner } as const;
    if ((await healthPeople(ctx, caller)).length === 0 || (await readShares(ctx, caller, owner._id)).length > 0) continue;
    const of = demo.kind ?? (await readVisitsSince(ctx, caller, owner._id, 0, 1))[0]?._id;
    if (!of) continue;
    const args = { memberId: owner._id, what: demo.what, of, withIds: [other._id] };
    const { people } = await openToShare(ctx, caller, args);
    if (!people.some(({ member }) => member._id === other._id)) continue;
    await putShares(ctx, caller, args, owner.role === "child" ? parent._id : owner._id);
  }
}
