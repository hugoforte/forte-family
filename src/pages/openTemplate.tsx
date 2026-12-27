import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { isSeenByNoMore, type ShownTask, type TaskShownTo } from "../../convex/lib/taskRules";
import { NO_SECTION, seenChoices } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { TypedLine } from "./LineFields";
import { openForm } from "./openForm";
import { linesOf, shownChoiceOf, type Project } from "./openProject";

// The form of a Project Template that is open: a change of one on its own page, and
// a Project that is to be saved as one on the page of that Project. `whose` is the
// template, or `from:` and the Project.

export type Template = FunctionReturnType<typeof api.projectTemplates.template>;
export type TemplateRow = FunctionReturnType<typeof api.projectTemplates.list>[number];

// The Tasks by the key of the line of their section, and by "" those in none. `key`
// is that of the last press of its button (lib/newKey.ts), until something is typed.
// `withDone` is about a Project: its done Tasks go in too.
export type TypedTemplate = { name: string; shownTo: TaskShownTo; withDone: boolean; sections: TypedLine[]; tasks: Record<string, TypedLine[]>; key: string };
export const LOOSE = "";
export const NEW_TEMPLATE: TypedTemplate = { name: "", shownTo: "everyone", withDone: false, sections: [], tasks: {}, key: "" };
// Of a Project that is over, what is done is what somebody wants to have again.
export const templateOf = (project: Pick<Project, "name" | "isFinished" | "openCount" | "ownerId" | "ownerRole" | "shownTo">, viewer: Doc<"members">): TypedTemplate => ({
  ...NEW_TEMPLATE,
  name: project.name,
  shownTo: startsAt(viewer, project),
  withDone: project.isFinished || project.openCount === 0,
});

export const pathOfTemplate = (templateId: string) => `/tasks/template/${templateId}`;
const FROM = "from:";
export const whoseFrom = (projectId: string) => `${FROM}${projectId}`;
export const pathOfTemplateForm = (whose: string) => (whose.startsWith(FROM) ? `/tasks/project/${whose.slice(FROM.length)}` : pathOfTemplate(whose));

// The parts of a template: first the Tasks in no section, when there are any, then
// each section, also one that holds nothing.
export function partsOf({ sections, tasks }: Pick<Template, "sections" | "tasks">) {
  const of = (id?: string) => tasks.filter(({ sectionId }) => sectionId === id);
  const loose = of();
  return [...(loose.length > 0 ? [{ id: LOOSE, name: sections.length === 0 ? "Tasks" : NO_SECTION, tasks: loose }] : []), ...sections.map(({ id, name }) => ({ id, name, tasks: of(id) }))];
}

// The choices that somebody has for a copy: no more people than see what it is of.
export const choicesFor = (viewer: Doc<"members">, members: Parameters<typeof isSeenByNoMore>[0], of: ShownTask) =>
  seenChoices(viewer.role).filter(([shownTo]) => isSeenByNoMore(members, { ownerId: viewer._id, ownerRole: viewer.role, shownTo }, of));
// What was picked, or the first choice where that is none of them.
export const pickedOf = (choices: ReturnType<typeof choicesFor>, picked: TaskShownTo): TaskShownTo => (choices.some(([shownTo]) => shownTo === picked) ? picked : (choices[0]?.[0] ?? "owner"));
// The same when a copy begins. It is written down in the form then, so that one which
// said "Only me" does not go to "Everyone" by itself once others see what it is of.
export const startsAt = (viewer: Doc<"members">, of: ShownTask, picked: TaskShownTo = "everyone"): TaskShownTo => pickedOf(choicesFor(viewer, [viewer], of), picked);

// The templates that this Member sees. Nothing until they are here, and none when
// they cannot load: the pages of Projects do without them, also when an older
// backend is back that has none.
export function useTemplates(wanted = true): TemplateRow[] | undefined {
  const queries = useMemo((): RequestForQueries => (wanted ? { list: { query: api.projectTemplates.list, args: {} } } : {}), [wanted]);
  const answer = useQueries(queries).list as TemplateRow[] | Error | undefined;
  return answer instanceof Error ? [] : answer;
}

// Which Tasks of a Project go into a template of it. Nothing while the answer for that
// box is on its way.
export type Kept = FunctionReturnType<typeof api.projectTemplates.kept>;
export function useKept(projectId: string | undefined, withDone: boolean): Kept | Error | undefined {
  const timeZone = deviceTimeZone();
  const queries = useMemo((): RequestForQueries => (projectId === undefined ? {} : { kept: { query: api.projectTemplates.kept, args: { projectId, withDone, timeZone } } }), [projectId, withDone, timeZone]);
  return useQueries(queries).kept as Kept | Error | undefined;
}

const asText = ({ name, shownTo, withDone, sections, tasks }: TypedTemplate) => JSON.stringify([name, shownTo, withDone, linesOf(sections), [LOOSE, ...sections.map(({ key }) => key)].map((key) => linesOf(tasks[key] ?? []))]);

export const {
  Provider: OpenTemplateProvider,
  useOpen: useOpenTemplate,
  useUnsaved: useUnsavedTemplate,
} = openForm<Template, TypedTemplate>({
  typedOf: (template) =>
    template
      ? {
          name: template.name,
          shownTo: shownChoiceOf(template),
          withDone: false,
          sections: template.sections.map(({ id, name }) => ({ key: id, id, title: name })),
          tasks: Object.fromEntries(partsOf(template).map(({ id, tasks }) => [id, tasks.map(({ _id, title }) => ({ key: _id, id: _id, title }))])),
          key: "",
        }
      : NEW_TEMPLATE,
  isSame: (a, b) => asText(a) === asText(b),
});

// Where the form of another template holds something, one form at a time.
export function useOtherTemplate(whose: string): string | null {
  const { form, unsaved } = useOpenTemplate();
  return form !== null && unsaved && form.whose !== whose ? form.whose : null;
}
