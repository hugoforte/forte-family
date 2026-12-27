import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { PROJECT_COLORS, TASK_SHOWN_TO, type ProjectColor, type TaskShownTo } from "../../convex/lib/taskRules";
import type { TypedLine } from "./LineFields";
import { openForm } from "./openForm";

// The form of a Project that is open: a new one on the page of Projects, and one
// that is there on its own page. `whose` is the Project, or "new".

export type Project = FunctionReturnType<typeof api.projects.project>;
export type ProjectRow = FunctionReturnType<typeof api.projects.list>["projects"][number];

export type TypedProject = { name: string; color: ProjectColor; shownTo: TaskShownTo; sections: TypedLine[] };

// Of a Task and of a Project. One that this page does not know is seen by its
// Owner alone, and so it stays. "The Parents" is no choice for a Child's: they
// see it either way.
export function shownChoiceOf({ shownTo, ownerRole }: { shownTo?: string; ownerRole?: "parent" | "child" }): TaskShownTo {
  const known = TASK_SHOWN_TO.find((to) => to === shownTo) ?? "owner";
  return known === "parents" && ownerRole === "child" ? "owner" : known;
}

// The lines that hold something, to see whether they changed.
export const linesOf = (lines: TypedLine[]) => lines.filter(({ id, title }) => id !== undefined || title.trim() !== "").map(({ id, title }) => [id, title]);
const asText = ({ name, color, shownTo, sections }: TypedProject) => JSON.stringify([name, color, shownTo, linesOf(sections)]);

export const {
  Provider: OpenProjectProvider,
  useOpen: useOpenProject,
  useUnsaved: useUnsavedProject,
} = openForm<Project, TypedProject>({
  typedOf: (project) =>
    project
      ? {
          name: project.name,
          color: PROJECT_COLORS.find((color) => color === project.color) ?? PROJECT_COLORS[0],
          shownTo: shownChoiceOf(project),
          sections: project.sections.map(({ id, name }) => ({ key: id, id, title: name })),
        }
      : { name: "", color: PROJECT_COLORS[0], shownTo: "everyone", sections: [] },
  isSame: (a, b) => asText(a) === asText(b),
});
