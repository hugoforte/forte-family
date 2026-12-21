import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { AREA_NAMES } from "../../convex/lib/accessRules";
import { userMessage } from "../lib/errors";

type Entry = FunctionReturnType<typeof api.proposals.mine>[number];

const STATUS_TEXT: Record<Entry["status"], string> = {
  pending: "Waiting for a Parent",
  approved: "Approved",
  declined: "Declined",
};

// Parents decide the Proposals waiting for them; every Member sees their own
// and their Agent's.
export function Proposals({ viewer }: { viewer: Doc<"members"> }) {
  const isParent = viewer.role === "parent";
  const pending = useQuery(api.proposals.pending, isParent ? {} : "skip");
  const mine = useQuery(api.proposals.mine, {});
  const decide = useMutation(api.proposals.decide);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<Id<"proposals"> | null>(null);

  async function run(proposalId: Id<"proposals">, approve: boolean) {
    setError(null);
    setDeciding(proposalId);
    try {
      await decide({ proposalId, approve });
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setDeciding(null);
    }
  }

  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Proposals</h1>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {isParent && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Waiting for a Parent</h2>
          {pending?.entries.length === 0 && <p className="text-sm text-stone-600">Nothing is waiting.</p>}
          <ul aria-label="Waiting for a Parent" className="space-y-3">
            {pending?.entries.map((p) => (
              <li key={p._id} className="space-y-3 rounded-lg bg-white p-4">
                <ProposalText p={p} />
                <div className="flex gap-3">
                  <button
                    type="button"
                    disabled={deciding !== null}
                    onClick={() => void run(p._id, true)}
                    className="min-h-11 flex-1 rounded-lg bg-brand-700 px-4 font-medium text-white disabled:opacity-60"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={deciding !== null}
                    onClick={() => void run(p._id, false)}
                    className="min-h-11 flex-1 rounded-lg border border-stone-300 px-4 font-medium disabled:opacity-60"
                  >
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {pending?.more && (
            <p className="text-sm text-stone-600">More are waiting: decide these, and the next ones show here.</p>
          )}
        </div>
      )}
      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Yours and your Agent&apos;s</h2>
        {mine?.length === 0 && <p className="text-sm text-stone-600">You and your Agent have proposed nothing.</p>}
        <ul aria-label="Yours and your Agent's" className="divide-y divide-stone-200 rounded-lg bg-white">
          {mine?.map((p) => (
            <li key={p._id} className="px-4 py-3">
              <ProposalText p={p} />
              <p className="text-sm text-stone-600">
                {STATUS_TEXT[p.status]}
                {p.decidedByName ? ` by ${p.decidedByName}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ProposalText({ p }: { p: Entry }) {
  return (
    <div className="min-w-0">
      <p className="break-words font-medium">{p.summary}</p>
      <p className="text-sm text-stone-500">
        {p.proposer} · {AREA_NAMES[p.area]} · {new Date(p.at).toLocaleString()}
      </p>
    </div>
  );
}
