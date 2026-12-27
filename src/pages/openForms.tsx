import { useEffect, type ReactNode } from "react";
import { PLAN_LIST_PATH, PLAN_PATH } from "../lib/mealPlan";
import { DoseChangesProvider, useDoseChanges, type Place } from "./doseChanges";
import { AgendaProvider, MEETING_DAY_PATH, MEETINGS_PATH, OpenAgendaItemProvider, OpenDayProvider, useUnsavedAgenda, useUnsavedAgendaItem, useUnsavedDay } from "./openAgenda";
import { OpenDocumentProvider, useUnsavedDocument } from "./openDocument";
import type { Unsaved } from "./openForm";
import { OpenItemProvider, useUnsavedItem } from "./openItem";
import { OpenMedicationProvider, useUnsavedMedication } from "./openMedication";
import { OpenPasteProvider, PASTE_PATH, useUnsavedPaste } from "./openPaste";
import { OpenProjectProvider, useUnsavedProject } from "./openProject";
import { OpenRecipeProvider, pathOfRecipeForm, RecipePagesProvider, useUnsavedRecipe } from "./openRecipe";
import { OpenTaskProvider, useUnsavedTask } from "./openTask";
import { OpenTemplateProvider, pathOfTemplateForm, useUnsavedTemplate } from "./openTemplate";
import { OpenVisitProvider, useUnsavedVisit } from "./openVisit";
import { PlanChangesProvider, useUnsavedPlan } from "./planChanges";
import { pathOfProjectForm } from "./ProjectForm";
import { SHOPPING_PASTE_PATH, SHOPPING_PATH, ShoppingChangesProvider, useUnsavedShopping } from "./shoppingChanges";
import { TaskListProvider, useUnsavedNewTask } from "./taskList";
import { TicksProvider, useUnsavedTicks } from "./taskTicks";

// Every form that waits for a Member who left its page, and every change of a
// Dose, of the Shopping List, of the Meal Plan, of the agenda and tick of a Task
// that is not saved, around the pages of a signed-in Member, so it goes with them.
export function OpenForms({ onUnsaved, children }: { onUnsaved: (unsaved: boolean) => void; children: ReactNode }) {
  return (
    <OpenVisitProvider>
      <OpenMedicationProvider>
        <OpenDocumentProvider>
          <OpenTaskProvider>
            <OpenProjectProvider>
              <OpenTemplateProvider>
                <TaskListProvider>
                  <OpenPasteProvider>
                    <TicksProvider>
                      <DoseChangesProvider>
                        <OpenItemProvider>
                          <OpenRecipeProvider>
                            <RecipePagesProvider>
                              <ShoppingChangesProvider>
                                <PlanChangesProvider>
                                  <OpenAgendaItemProvider>
                                    <OpenDayProvider>
                                      <AgendaProvider>
                                        <Watch onUnsaved={onUnsaved} />
                                        {children}
                                      </AgendaProvider>
                                    </OpenDayProvider>
                                  </OpenAgendaItemProvider>
                                </PlanChangesProvider>
                              </ShoppingChangesProvider>
                            </RecipePagesProvider>
                          </OpenRecipeProvider>
                        </OpenItemProvider>
                      </DoseChangesProvider>
                    </TicksProvider>
                  </OpenPasteProvider>
                </TaskListProvider>
              </OpenTemplateProvider>
            </OpenProjectProvider>
          </OpenTaskProvider>
        </OpenDocumentProvider>
      </OpenMedicationProvider>
    </OpenVisitProvider>
  );
}

// Kept up to date above, where it outlives this: the session can end while
// something is not saved, and all of this goes at once then.
function Watch({ onUnsaved }: { onUnsaved: (unsaved: boolean) => void }) {
  const { unsaved } = useUnsavedForms();
  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);
  return null;
}

// For the frame around the pages, which asks before a sign-out loses something:
// what is not saved, where it waits, and how to let all of it go.
export function useUnsavedForms(): Unsaved & { what: string; places: Place[] } {
  const task = useUnsavedTask();
  const project = useUnsavedProject();
  const template = useUnsavedTemplate();
  const newTask = useUnsavedNewTask();
  const recipe = useUnsavedRecipe();
  const shopping = useUnsavedShopping();
  const plan = useUnsavedPlan();
  const isPlanning = plan !== null && plan.running.length > 0;
  const agenda = useUnsavedAgenda();
  // The page whose Ingredients are on their way to the Shopping List, or back.
  const fromRecipe = shopping?.bringing === SHOPPING_PASTE_PATH ? null : (shopping?.bringing ?? null);
  const forms: { form: Unsaved | null; what: string; pathname: string }[] = [
    { form: useUnsavedVisit(), what: "a Visit", pathname: "/health/visits" },
    { form: useUnsavedMedication(), what: "a Medication", pathname: "/health/medications" },
    { form: useUnsavedDocument(), what: "a report", pathname: "/health/reports" },
    { form: task, what: "a Task", pathname: `/tasks/task/${task?.form?.whose}` },
    { form: project, what: "a Project", pathname: pathOfProjectForm(project?.form?.whose) },
    { form: template, what: "a template", pathname: pathOfTemplateForm(template?.form?.whose ?? "") },
    { form: useUnsavedPaste(), what: "a list of Tasks", pathname: PASTE_PATH },
    // One on each page that can add a Task.
    ...(newTask?.pathnames ?? []).map((pathname) => ({ form: newTask, what: "a new Task", pathname })),
    { form: useUnsavedItem(), what: "an Item", pathname: SHOPPING_PATH },
    { form: shopping?.hasNew ? shopping : null, what: "a new Item", pathname: SHOPPING_PATH },
    { form: shopping?.hasPasted || shopping?.bringing === SHOPPING_PASTE_PATH ? shopping : null, what: "a list of Items", pathname: SHOPPING_PASTE_PATH },
    { form: recipe, what: "a Recipe", pathname: pathOfRecipeForm(recipe?.form?.whose ?? "") },
    ...(plan?.writtenAt ?? []).map((pathname) => ({ form: plan, what: "a Meal", pathname })),
    // The same words for both, which do not say that somebody has something for the Parents.
    { form: agenda?.hasNew ? agenda : null, what: "the Family Meeting", pathname: MEETINGS_PATH },
    { form: useUnsavedAgendaItem(), what: "the Family Meeting", pathname: MEETINGS_PATH },
    { form: useUnsavedDay(), what: "the day of the Family Meeting", pathname: MEETING_DAY_PATH },
  ].filter(({ form }) => form?.unsaved);
  const doses = useDoseChanges();
  const ticks = useUnsavedTicks();
  const what: string[] = [];
  if (forms.length > 0) what.push(`What you wrote about ${[...new Set(forms.map(({ what }) => what))].join(" and ")} is not saved.`);
  if (doses.unsaved) what.push("A change to a Dose is not saved.");
  if (ticks?.unsaved) what.push("A tick of a Task is not saved.");
  if (shopping?.hasTicks) what.push("A tick on the Shopping List is not saved.");
  const isMeetingChanging = agenda !== null && agenda.running !== null && !agenda.hasNew;
  if (isMeetingChanging) what.push("A change in Meetings is not saved.");
  if (fromRecipe) what.push(`The Ingredients of ${fromRecipe === PLAN_LIST_PATH ? "your Meals" : "a Recipe"} are still on their way to the Shopping List or back.`);
  if (isPlanning) what.push("A change of the Meal Plan or of a Wish is not saved.");
  return {
    unsaved: what.length > 0,
    what: what.join(" "),
    places: [
      ...forms.map(({ pathname }) => ({ pathname })),
      ...[...doses.changes.values()].map(({ place }) => place),
      ...(ticks?.pathnames ?? []).map((pathname) => ({ pathname })),
      ...(shopping?.hasTicks ? [{ pathname: SHOPPING_PATH }] : []),
      ...(isMeetingChanging ? [{ pathname: MEETINGS_PATH }] : []),
      ...(fromRecipe ? [{ pathname: fromRecipe }] : []),
      ...(isPlanning ? [{ pathname: PLAN_PATH }] : []),
    ],
    close: () => {
      forms.forEach(({ form }) => form?.close());
      doses.close();
      ticks?.close();
      shopping?.close();
      plan?.close();
      agenda?.close();
    },
  };
}
