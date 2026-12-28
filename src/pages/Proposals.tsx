import { Component, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { AREA_NAMES, PROPOSAL_STATUS_NAMES } from "../../convex/lib/accessRules";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { userMessage } from "../lib/errors";
import { AgendaProposal } from "./AgendaProposal";
import { HealthProposal } from "./HealthProposal";
import { NoteProposal } from "./NoteProposal";
import { RecipeProposal, writesRecipe } from "./RecipeProposal";
import { TakeBackAsk } from "./TakeBackAsk";

type Entry = FunctionReturnType<typeof api.proposals.mine>[number];

// Parents decide the Proposals waiting for them; every Member sees their own
// and their Agent's.
export function Proposals({ viewer }: { viewer: Doc<"members"> }) {
  const isParent = viewer.role === "parent";
  const pending = useQuery(api.proposals.pending, isParent ? {} : "skip");
  const mine = useQuery(api.proposals.mine, {});
  const decide = useMutation(api.proposals.decide);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<Id<"proposals"> | null>(null);

  async function run(proposalId: Id<"proposals">, approve: boolean, recordSeen?: true) {
    setError(null);
    setDeciding(proposalId);
    try {
      await decide({ proposalId, approve, ...(recordSeen && { recordSeen }) });
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setDeciding(null);
    }
  }

  return (
    <section className={`page ${isParent ? "page-columns" : ""}`}>
      <div className="page-head">
        <h1>Proposals</h1>
      </div>
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <PageMessage message={message} takesFocus />
      <div className="columns">
        {isParent && (
          <div className="col">
            <div className="section">
              <h2>Waiting for a Parent</h2>
              {pending?.entries.length === 0 && <Empty icon="proposals">Nothing is waiting.</Empty>}
              <ul aria-label="Waiting for a Parent" className="cards">
                {pending?.entries.map((p) => (
                  <li key={p._id} className="card">
                    <ProposalText p={p} />
                    {writesRecipe(p.kind) && <RecipeProposal proposalId={p._id} />}
                    {p.area === "meetings" && <AgendaProposal proposalId={p._id} />}
                    {p.area === "notes" && <NoteProposal proposalId={p._id} />}
                    {p.area === "health" ? (
                      <OnlyDeclineOnError disabled={deciding !== null} onDecline={() => void run(p._id, false)}>
                        <HealthProposal
                          proposalId={p._id}
                          kind={p.kind}
                          unit={viewer.weightUnit ?? "kg"}
                          disabled={deciding !== null}
                          onApproveSeen={() => void run(p._id, true, true)}
                          onDecline={() => void run(p._id, false)}
                        />
                      </OnlyDeclineOnError>
                    ) : (
                      <div className="btn-row">
                        <button type="button" disabled={deciding !== null} onClick={() => void run(p._id, true)} className="btn btn-primary">
                          Approve
                        </button>
                        <button type="button" disabled={deciding !== null} onClick={() => void run(p._id, false)} className="btn btn-secondary">
                          Decline
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {pending?.more && <p className="meta">More are waiting: decide these, and the next ones show here.</p>}
            </div>
          </div>
        )}
        <div className="col">
          <div className="section">
            <h2>Yours and your Agent&apos;s</h2>
            {mine?.length === 0 && <Empty icon="proposals">You and your Agent have proposed nothing.</Empty>}
            <ul aria-label="Yours and your Agent's" className="list">
              {mine?.map((p) => (
                <li key={p._id} className="stack">
                  <ProposalText p={p} />
                  <p className="meta">
                    {PROPOSAL_STATUS_NAMES[p.status]}
                    {p.decidedByName ? ` by ${p.decidedByName}` : ""}
                  </p>
                  {p.area === "notes" && p.status === "pending" && <NoteProposal proposalId={p._id} isMine />}
                  {/* Two alike are told apart by when they were asked. */}
                  {!isParent && p.area === "health" && p.status === "pending" && <TakeBackAsk proposalId={p._id} name={`${p.summary}, ${new Date(p.at).toLocaleString()}`} isReport={p.kind === "document.add"} onTakenBack={setMessage} />}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

// A record that the page cannot show takes no other Proposal down with it, and
// nobody approves what they could not see.
class OnlyDeclineOnError extends Component<{ disabled: boolean; onDecline: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("The record of a Proposal could not be shown:", error);
  }

  render() {
    const { disabled, onDecline, children } = this.props;
    if (!this.state.failed) return children;
    return (
      <>
        <p role="alert" className="refusal">The record could not be shown. This can only be declined.</p>
        <div className="btn-row">
          <button type="button" disabled={disabled} onClick={onDecline} className="btn btn-secondary">
            Decline
          </button>
        </div>
      </>
    );
  }
}

function ProposalText({ p }: { p: Entry }) {
  return (
    <div className="min-w-0">
      <p className="row-title">{p.summary}</p>
      <p className="meta-minor">
        {p.proposer} · {AREA_NAMES[p.area]} · {new Date(p.at).toLocaleString()}
      </p>
    </div>
  );
}
