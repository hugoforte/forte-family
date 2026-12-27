import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Decision } from "../../convex/lib/accessRules";
import { parseLink } from "../../convex/lib/pageLink";
import { parseRecipe } from "../../convex/lib/recipeRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { OtherForm, SubmitButton } from "./openForm";
import { mergeTyped, pathOfRecipeForm, useOpenRecipe, useRecipePages, type Recipe, type TypedRecipe } from "./openRecipe";
import { Fact } from "./TaskFacts";

type Props = {
  // The Recipe as it is now, and an Error once it is deleted or this Member may no
  // longer open it. Nothing for a new one.
  live?: Recipe | Error;
  // Whether this Member adds a new one, or a Parent has to say yes. Only with the list
  // of the Recipes around it, which knows.
  add?: Decision | "loading";
  // `recipeId` is that of a new Recipe that is there now.
  onDone: (message: string, recipeId?: string) => void;
};

// The form of a Recipe, new or there: a name, and two boxes that take what somebody
// types or pastes as it is. What is typed lives above the page (openRecipe.tsx).
export function RecipeForm({ live, add: mayAdd, onDone }: Props) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenRecipe();
  const { page, forgetPage } = useRecipePages();
  const form = open!;
  const { opened, typed, saving, error } = form;
  const isReading = page === "reading";
  const locked = saving || isReading;
  const add = useMutation(api.recipes.add);
  const edit = useMutation(api.recipes.change);
  const help = useId();

  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current !== null && opened !== null && current.version !== opened.version;
  const gone = opened !== null && live instanceof ConvexError && !saving;
  const asks = opened === null ? mayAdd === "propose" : opened.change === "propose";
  // The app reads a page only for whoever adds the Recipe without a Parent.
  const mayRead = opened === null && (mayAdd === "allow" || mayAdd === "loading");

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
    if (locked) return;
    try {
      // What is too long is said here, before anything is sent.
      const fields = parseRecipe(typed);
      change({ saving: true, error: null });
      // The version the form opened with, so a change made while it is open is refused
      // rather than overwritten.
      const { status, recipeId } = opened ? { ...(await edit({ recipeId: opened._id, version: opened.version, ...fields })), recipeId: undefined } : await add(fields);
      forgetPage();
      close();
      onDone(status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : `“${fields.name}” was added.`, recipeId);
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Recipe could not be saved");
      change({ saving: false, error: userMessage(err) });
    }
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    forgetPage();
    close();
  }

  const input = (what: "name" | "servings" | "time") => ({ autoComplete: "off", value: typed[what], onChange: (e: ChangeEvent<HTMLInputElement>) => type({ [what]: e.target.value }), readOnly: locked, className: "input" });
  const box = (what: "ingredients" | "steps") => ({ dir: "auto", autoComplete: "off", value: typed[what], onChange: (e: ChangeEvent<HTMLTextAreaElement>) => type({ [what]: e.target.value }), readOnly: locked, className: "textarea" });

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
        {mayRead && <FromPage typed={typed} isLoading={mayAdd === "loading"} locked={locked} onType={type} />}
        <label className="field">
          <span>Name</span>
          <input required {...input("name")} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>For how many (optional)</span>
            <input {...input("servings")} />
          </label>
          <label className="field">
            <span>How long (optional)</span>
            <input {...input("time")} />
          </label>
        </div>
        {!mayRead && <LinkField typed={typed} locked={locked} onType={type} />}
        <label className="field">
          <span>Ingredients, one a line</span>
          <textarea rows={8} {...box("ingredients")} aria-describedby={help} />
        </label>
        <p id={help} className="meta">
          Type them or paste them, such as “2 onions, chopped”. A line that ends with a colon is a heading, here and in the steps: “For the sauce:”.
        </p>
        <label className="field">
          <span>Steps</span>
          <textarea rows={10} {...box("steps")} />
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
          {!gone && <SubmitButton saving={saving} disabled={isReading}>{asks ? "Send to a Parent" : opened ? "Save" : "Add"}</SubmitButton>}
          <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
        {asks && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
      </form>
    </>
  );
}

type LinkProps = { typed: TypedRecipe; locked: boolean; onType: (what: Partial<TypedRecipe>) => void; onEnter?: () => void; help?: string };
const LinkField = ({ typed, locked, onType, onEnter, help }: LinkProps) => (
  <label className="field">
    <span>Link (optional)</span>
    <input
      inputMode="url"
      autoCapitalize="none"
      spellCheck={false}
      autoComplete="off"
      placeholder="https://…"
      value={typed.link}
      onChange={(e) => onType({ link: e.target.value })}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !onEnter) return;
        e.preventDefault();
        onEnter();
      }}
      readOnly={locked}
      aria-describedby={help}
      className="input"
    />
  </label>
);

// The link of a new Recipe, whose page fills the rest of the form. Only a press reads it.
function FromPage({ typed, isLoading, locked, onType }: LinkProps & { isLoading: boolean }) {
  const { page, readPage, forgetPage } = useRecipePages();
  const [wrong, setWrong] = useState<string | null>(null);
  const help = useId();

  function read() {
    if (locked || isLoading) return;
    forgetPage();
    try {
      // What is no link is said here, before anything is sent.
      const link = parseLink(typed.link);
      setWrong(link ? null : "Paste a link first");
      if (!link) return;
    } catch (err) {
      setWrong(userMessage(err));
      return;
    }
    const others = Object.entries(typed).some(([what, text]) => what !== "link" && text.trim() !== "");
    if (others && !window.confirm("Replace what you wrote with the Recipe on this page?")) return;
    void readPage(typed);
  }

  const problem = wrong ?? (typeof page === "object" && page && "lost" in page ? page.lost : null);
  return (
    <>
      <LinkField
        typed={typed}
        locked={locked}
        help={help}
        onEnter={read}
        onType={(what) => {
          setWrong(null);
          forgetPage();
          onType(what);
        }}
      />
      <p id={help} className="meta">Paste the link of a page with a Recipe, and the app fills in the rest for you to check.</p>
      <button type="button" aria-disabled={locked || isLoading} onClick={read} className="btn btn-secondary btn-block">
        {page === "reading" ? "Reading the page…" : isLoading ? "Loading…" : "Read it"}
      </button>
      {problem !== null && <p role="alert" className="form-msg alert-msg">{problem}</p>}
      {typeof page === "object" && page && "site" in page && <p role="status" className="form-msg status-msg">Filled in from {page.site}. Check it before you add it.</p>}
    </>
  );
}

// The parts that somebody else changed meanwhile, as they are now.
function WhatIsNew({ was, now }: { was: Recipe; now: Recipe }) {
  const parts = [
    { name: "Name", was: was.name, now: now.name },
    { name: "For how many", was: was.servings, now: now.servings },
    { name: "How long", was: was.time, now: now.time },
    { name: "Link", was: was.link, now: now.link },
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
