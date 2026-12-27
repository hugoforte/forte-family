import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { parseRecipe } from "../../convex/lib/recipeRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { OtherForm, SubmitButton } from "./openForm";
import { mergeTyped, pathOfRecipeForm, useOpenRecipe, type Recipe, type TypedRecipe } from "./openRecipe";
import { Fact } from "./TaskFacts";

type Props = {
  // The Recipe as it is now, and an Error once it is deleted or this Member may no
  // longer open it. Nothing for a new one.
  live?: Recipe | Error;
  // Whether a Parent has to say yes to a new one.
  asksToAdd?: boolean;
  // `recipeId` is that of a new Recipe that is there now.
  onDone: (message: string, recipeId?: string) => void;
};

// The form of a Recipe, new or there: a name, and two boxes that take what somebody
// types or pastes as it is. What is typed lives above the page (openRecipe.tsx).
export function RecipeForm({ live, asksToAdd = false, onDone }: Props) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenRecipe();
  const form = open!;
  const { opened, typed, saving, error } = form;
  const add = useMutation(api.recipes.add);
  const edit = useMutation(api.recipes.change);
  const help = useId();

  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current !== null && opened !== null && current.version !== opened.version;
  const gone = opened !== null && live instanceof ConvexError && !saving;
  const asks = opened === null ? asksToAdd : opened.change === "propose";

  // Opened a moment ago, or shown again to a Member who had left it.
  const [kept] = useState(unsaved);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  const type = (what: Partial<TypedRecipe>) => change({ typed: { ...typed, ...what } });

  // In two steps, so that what is typed still counts as unsaved.
  function loadCurrent(was: Recipe, now: Recipe) {
    load(now);
    change({ typed: mergeTyped(typed, was, now) });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    try {
      // What is too long is said here, before anything is sent.
      const fields = parseRecipe(typed);
      change({ saving: true, error: null });
      // The version the form opened with, so a change made while it is open is refused
      // rather than overwritten.
      const { status, recipeId } = opened ? { ...(await edit({ recipeId: opened._id, version: opened.version, ...fields })), recipeId: undefined } : await add(fields);
      close();
      onDone(status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : `“${fields.name}” was added.`, recipeId);
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Recipe could not be saved");
      change({ saving: false, error: userMessage(err) });
    }
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  const title = opened ? "Change a Recipe" : "New Recipe";
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="card form gap-4">
        {form.loads > 0 && (
          <LoadedCurrent key={form.loads} changed={changed}>
            This is the current version, with what you typed in the other parts. Look at it, then save.
          </LoadedCurrent>
        )}
        {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
        <label className="field">
          <span>Name</span>
          <input required autoComplete="off" value={typed.name} onChange={(e) => type({ name: e.target.value })} readOnly={saving} className="input" />
        </label>
        <label className="field">
          <span>For how many (optional)</span>
          <input autoComplete="off" value={typed.servings} onChange={(e) => type({ servings: e.target.value })} readOnly={saving} className="input" />
        </label>
        <label className="field">
          <span>Ingredients, one a line</span>
          <textarea rows={8} dir="auto" autoComplete="off" value={typed.ingredients} onChange={(e) => type({ ingredients: e.target.value })} readOnly={saving} aria-describedby={help} className="textarea" />
        </label>
        <p id={help} className="meta">
          Type them or paste them, such as “2 onions, chopped”. A line that ends with a colon is a heading, here and in the steps: “For the sauce:”.
        </p>
        <label className="field">
          <span>Steps</span>
          <textarea rows={10} dir="auto" autoComplete="off" value={typed.steps} onChange={(e) => type({ steps: e.target.value })} readOnly={saving} className="textarea" />
        </label>
        <p className="meta">Everyone with Access to Food sees it.</p>
        {gone ? (
          <div className="card warn">
            <p role="alert" className="meta">
              <strong className="row-title">You can no longer open this Recipe.</strong> What you wrote is still here: make it a new Recipe, or cancel.
            </p>
            <button type="button" onClick={makeNew} className="btn btn-secondary btn-block">
              Make it a new Recipe
            </button>
          </div>
        ) : (
          <SaveProblem
            what="Recipe"
            changed={changed}
            pending={saving}
            error={error}
            loses="Loading the current version replaces what you typed in the parts below, and keeps the rest."
            onLoad={() => opened && current && loadCurrent(opened, current)}
          >
            {opened && current && <WhatIsNew was={opened} now={current} />}
          </SaveProblem>
        )}
        <NoConnection saving={saving} />
        <div className="btn-row">
          {!gone && <SubmitButton saving={saving}>{asks ? "Send to a Parent" : opened ? "Save" : "Add"}</SubmitButton>}
          <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
        {asks && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
      </form>
    </>
  );
}

// The parts that somebody else changed meanwhile, as they are now.
function WhatIsNew({ was, now }: { was: Recipe; now: Recipe }) {
  const parts = [
    { name: "Name", was: was.name, now: now.name },
    { name: "For how many", was: was.servings, now: now.servings },
    { name: "Ingredients", was: was.ingredients, now: now.ingredients },
    { name: "Steps", was: was.steps, now: now.steps },
  ];
  const others = parts.filter((part) => part.was !== part.now);
  return (
    <>
      <dl className="kv">
        {others.map(({ name, now }) => (
          <Fact key={name} name={name}>
            <span dir="auto" className="event-text">{now || "None"}</span>
          </Fact>
        ))}
      </dl>
      {others.length < parts.length && <p className="meta">The rest is as you opened it.</p>}
    </>
  );
}

export const OtherRecipe = ({ whose }: { whose: string }) => <OtherForm what="Recipe" to={pathOfRecipeForm(whose)} />;
