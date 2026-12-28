import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { NamesLost, useMembers } from "../design/familyNames";
import { userMessage } from "../lib/errors";
import { offersSignInSetup, signInSetupProblem, signInSetupProgress } from "../lib/signInSetup";
import { inWords } from "../lib/tasks";
import { WorkerCheck } from "./WorkerCheck";

type ThatGo = FunctionReturnType<typeof api.tasks.thatGo>;

// What a Parent is asked before a Member goes. Only of a Child it says how many
// Private Tasks, Projects and templates go too: a Parent's are nobody's to count
// (ADR-0014).
function removeQuestion(name: string, thatGo: ThatGo | Error | undefined): string {
  const question = `Remove ${name} from the Family?`;
  if (thatGo === undefined || thatGo instanceof Error || thatGo.privateTasks === null) return `${question} If they have Private Tasks, Projects, templates or Notes, those are deleted too.`;
  const counts = ([["Task", thatGo.privateTasks], ["Project", thatGo.privateProjects ?? 0], ["template", thatGo.privateTemplates ?? 0]] as const).filter(([, count]) => count > 0);
  const notes = "If they have Private Notes, those are deleted too.";
  if (counts.length === 0) return `${question} ${notes}`;
  const what = inWords(counts.map(([one, count]) => `${count} Private ${one}${count === 1 ? "" : "s"}`));
  return `${question} Deleted too: ${what}. ${notes} What they shared stays.`;
}

export function Family({ viewer }: { viewer: Doc<"members"> }) {
  const { members, isLost } = useMembers();
  const children = (viewer.role === "parent" ? (members ?? []) : []).filter((m) => m.role === "child").map((m) => m._id);
  // Not useQuery, which throws where this Parent has no Access to Tasks.
  const ofChildren = useMemo((): RequestForQueries => Object.fromEntries(children.map((memberId) => [memberId, { query: api.tasks.thatGo, args: { memberId } }])), [children.join()]);
  const thatGo = useQueries(ofChildren) as Record<string, ThatGo | Error | undefined>;
  const remove = useMutation(api.members.remove);
  const resetSignIn = useMutation(api.members.resetSignIn);
  const setUpSignIn = useMutation(api.signInSetup.start);
  const isParent = viewer.role === "parent";
  const [actionError, setActionError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(userMessage(err));
    }
  }

  async function confirmAndRun(question: string, action: () => Promise<unknown>) {
    if (window.confirm(question)) await run(action);
  }

  return (
    <section className={`page ${isParent ? "page-columns" : ""}`}>
      <div className="page-head">
        <h1>Family</h1>
      </div>
      {actionError && <p role="alert" className="form-msg alert-msg">{actionError}</p>}
      <div className="columns">
        <div className="col">
          {isLost ? <NamesLost what="The Members" /> : <ul aria-label="Members" className="list">
            {members?.map((m) => (
              <li key={m._id} className="member-row">
                <div className="row-main">
                  <p className="row-title">{m.name}</p>
                  <p className="meta-minor">
                    {m.role === "parent" ? "Parent" : "Child"}
                    {m.email ? ` · ${m.email}` : ""}
                    {isParent && m.signedIn === false
                      ? m.signedInBefore
                        ? " · sign-in reset, not signed in again yet"
                        : " · not signed in yet"
                      : ""}
                  </p>
                </div>
                {isParent && m._id !== viewer._id && (
                  <div className="btn-col">
                    {offersSignInSetup(m) && (
                      <button type="button" onClick={() => void run(() => setUpSignIn({ memberId: m._id }))} className="btn btn-quiet">
                        Set up sign-in
                      </button>
                    )}
                    {m.signedIn && (
                      // For a Member whose sign-in was recreated and no longer links.
                      <button
                        type="button"
                        onClick={() =>
                          void confirmAndRun(
                            `Reset the sign-in of ${m.name}? Use this when their sign-in was recreated and no longer gets them in. It signs no one out: the next sign-in with their email address takes over.`,
                            () => resetSignIn({ memberId: m._id }),
                          )
                        }
                        className="btn btn-quiet"
                      >
                        Reset sign-in
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void confirmAndRun(removeQuestion(m.name, thatGo[m._id]), () => remove({ memberId: m._id }))}
                      className="btn btn-danger"
                    >
                      Remove
                    </button>
                  </div>
                )}
                {isParent && m.signedIn === false && (
                  <div className="min-w-0 basis-full">
                    {/* The button goes away while a try runs, so this line says how it goes. */}
                    <p aria-live="polite" className="meta">{signInSetupProgress(m)}</p>
                    {signInSetupProblem(m) && <p className="alert-text">{signInSetupProblem(m)}</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>}
          {isParent && (
            <Link to="/access" className="link-row">
              <span>Access: what Members and Agents may do</span>
              <span aria-hidden="true" className="chev">
                ›
              </span>
            </Link>
          )}
        </div>
        {isParent && (
          <div className="col">
            <AddMember />
            <WorkerCheck />
          </div>
        )}
      </div>
    </section>
  );
}

// How adding a Member went, and then how setting up their sign-in goes.
function Added({ name, memberId }: { name: string; memberId: Id<"members"> }) {
  const member = useMembers().members?.find((m) => m._id === memberId);
  const problem = member ? signInSetupProblem(member) : null;
  if (problem) return <p role="alert" className="form-msg alert-msg">{problem}</p>;
  const status = member?.signInSetup?.status;
  return (
    <p role="status" className="form-msg status-msg">
      {status === "running" ? `${name} was added. Setting up their sign-in…` : status === "done" ? `${name} was added and can sign in now.` : `${name} was added.`}
    </p>
  );
}

function AddMember() {
  const add = useMutation(api.members.add);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"parent" | "child">("child");
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ name: string; memberId: Id<"members"> } | null>(null);
  // While an add is in flight the form is locked, so a second submit cannot
  // repeat it and clearing the fields cannot erase newer typing.
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const memberId = await add({ name, email, role });
      setAdded({ name: name.trim(), memberId });
      setName("");
      setEmail("");
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label="Add a Member" className="card form">
      <h2>Add a Member</h2>
      <p className="meta">They sign in with this email address to join.</p>
      <label className="field">
        <span>Name</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} readOnly={pending} className="input" />
      </label>
      <label className="field">
        <span>Email address</span>
        <input required type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={pending} className="input" />
      </label>
      <fieldset disabled={pending}>
        <legend className="legend">Role</legend>
        <div className="radios">
          {(["child", "parent"] as const).map((r) => (
            <label key={r}>
              <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
              {r === "parent" ? "Parent" : "Child"}
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      {added && !error && <Added {...added} />}
      <button type="submit" disabled={pending} className="btn btn-primary btn-lg btn-block">
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}
