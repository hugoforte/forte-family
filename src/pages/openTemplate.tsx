import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { isSeenByNoMore, type ShownTask, type TaskShownTo } from "../../convex/lib/taskRules";
import { NO_SECTION, seenChoices } from "../lib/tasks";
import type { TypedLine } from "./LineFields";
import { openForm } from "./openForm";
import { linesOf, shownChoiceOf } from "./openProject";

// The form of a Project Template that is open: a change of one on its own page, and
// a Project that is to be saved as one on the page of that Project. `whose` is the
// template, or `from:` and the Project.

export type Template = FunctionReturnType<typeof api.projectTemplates.template>;
export type TemplateRow = FunctionReturnType<typeof api.projectTemplates.list>[number];

// The Tasks by the key of the line of their section, and by "" those in none. `key`
// is that of the last press of its button (lib/newKey.ts), until something is typed.
export type TypedTemplate = { name: string; shownTo: TaskShownTo; sections: TypedLine[]; tasks: Record<string, TypedLine[]>; key: string };
export const LOOSE = "";
export const NEW_TEMPLATE: TypedTemplate = { name: "", shownTo: "everyone", sections: [], tasks: {}, key: "" };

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

// The templates that this Member sees. Nothing until they are here, and none when
// they cannot load: the pages of Projects do without them, also when an older
// backend is back that has none.
export function useTemplates(wanted = true): TemplateRow[] | undefined {
  const queries = useMemo((): RequestForQueries => (wanted ? { list: { query: api.projectTemplates.list, args: {} } } : {}), [wanted]);
  const answer = useQueries(queries).list as TemplateRow[] | Error | undefined;
  return answer instanceof Error ? [] : answer;
}

const asText = ({ name, shownTo, sections, tasks }: TypedTemplate) => JSON.stringify([name, shownTo, linesOf(sections), [LOOSE, ...sections.map(({ key }) => key)].map((key) => linesOf(tasks[key] ?? []))]);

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
