import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { userMessage } from "../lib/errors";
import { offersSignInSetup, signInSetupProblem, signInSetupProgress } from "../lib/signInSetup";
import { WorkerCheck } from "./WorkerCheck";

export function Family({ viewer }: { viewer: Doc<"members"> }) {
  const members = useQuery(api.members.list, {});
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
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Family</h1>
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
      <ul aria-label="Members" className="divide-y divide-stone-200 rounded-lg bg-white">
        {members?.map((m) => (
          <li key={m._id} className="space-y-1 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words font-medium">{m.name}</p>
                <p className="truncate text-sm text-stone-500">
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
                <div className="flex shrink-0 flex-col items-end">
                  {offersSignInSetup(m) && (
                    <button type="button" onClick={() => void run(() => setUpSignIn({ memberId: m._id }))} className="min-h-11 px-2 text-sm text-stone-700">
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
                      className="min-h-11 px-2 text-sm text-stone-700"
                    >
                      Reset sign-in
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void confirmAndRun(`Remove ${m.name} from the Family?`, () => remove({ memberId: m._id }))}
                    className="min-h-11 px-2 text-sm text-red-700"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
            {isParent && m.signedIn === false && (
              // The button goes away while a try runs, so this line says how it goes.
              <p aria-live="polite" className="text-sm text-stone-600">{signInSetupProgress(m)}</p>
            )}
            {signInSetupProblem(m) && <p className="break-words text-sm text-red-700">{signInSetupProblem(m)}</p>}
          </li>
        ))}
      </ul>
      {isParent && (
        <Link
          to="/access"
          className="flex min-h-12 items-center justify-between rounded-lg bg-white px-4 font-medium text-brand-800"
        >
          Access: what Members and Agents may do
          <span aria-hidden="true">›</span>
        </Link>
      )}
      {isParent && <AddMember />}
      {isParent && <WorkerCheck />}
    </section>
  );
}

// How adding a Member went, and then how setting up their sign-in goes.
function Added({ name, memberId }: { name: string; memberId: Id<"members"> }) {
  const member = useQuery(api.members.list, {})?.find((m) => m._id === memberId);
  const problem = member ? signInSetupProblem(member) : null;
  if (problem) return <p role="alert" className="break-words text-sm text-red-700">{problem}</p>;
  const status = member?.signInSetup?.status;
  return (
    <p role="status" className="break-words text-sm text-brand-700">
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
    <form onSubmit={submit} aria-label="Add a Member" className="space-y-3 rounded-lg bg-white p-4">
      <h2 className="text-lg font-semibold">Add a Member</h2>
      <p className="text-sm text-stone-600">They sign in with this email address to join.</p>
      <label className="block">
        <span className="text-sm font-medium">Name</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          readOnly={pending}
          className="mt-1 block min-h-11 w-full rounded-md border border-stone-300 px-3"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Email address</span>
        <input
          required
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          readOnly={pending}
          className="mt-1 block min-h-11 w-full rounded-md border border-stone-300 px-3"
        />
      </label>
      <fieldset disabled={pending} className="flex gap-4">
        <legend className="text-sm font-medium">Role</legend>
        {(["child", "parent"] as const).map((r) => (
          <label key={r} className="flex min-h-11 items-center gap-2">
            <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
            {r === "parent" ? "Parent" : "Child"}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {added && !error && <Added {...added} />}
      <button
        type="submit"
        disabled={pending}
        className="min-h-12 w-full rounded-lg bg-brand-700 px-4 font-medium text-white disabled:opacity-60"
      >
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}
