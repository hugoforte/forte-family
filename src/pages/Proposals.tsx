import { Component, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { AREA_NAMES, PROPOSAL_STATUS_NAMES } from "../../convex/lib/accessRules";
import { PageMessage, type Message } from "../design/changedSince";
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
  const [message, setMessage] = useState<string | null>(null);
  const [isDeciding, setDeciding] = useState(false);
  // What came of the last decision, and how many Proposals stood before that one. It is
  // said in the place of the one that is gone, and has the focus that went with it, so the
  // next one is one key away and a long page does not jump.
  const [outcome, setOutcome] = useState<{ message: Message; at: number } | null>(null);
  const waiting = pending?.entries ?? [];

  async function run(proposalId: Id<"proposals">, approve: boolean, recordSeen?: true) {
    if (isDeciding) return;
    const at = waiting.findIndex((p) => p._id === proposalId);
    setOutcome(null);
    setDeciding(true);
    try {
      const cameOut = await decide({ proposalId, approve, ...(recordSeen && { recordSeen }) });
      setOutcome({ message: [approve ? "Approved." : "Declined.", cameOut].filter(Boolean).join(" "), at });
    } catch (err) {
      setOutcome({ message: { lost: userMessage(err) }, at });
    } finally {
      setDeciding(false);
    }
  }
  const cards = waiting.map((p) => (
    <li key={p._id} className="card">
      <ProposalText p={p} />
      {writesRecipe(p.kind) && <RecipeProposal proposalId={p._id} />}
      {p.area === "meetings" && <AgendaProposal proposalId={p._id} />}
      {p.area === "notes" && <NoteProposal proposalId={p._id} />}
      {p.area === "health" ? (
        <OnlyDeclineOnError disabled={isDeciding} onDecline={() => void run(p._id, false)}>
          <HealthProposal
            proposalId={p._id}
            kind={p.kind}
            unit={viewer.weightUnit ?? "kg"}
            disabled={isDeciding}
            onApproveSeen={() => void run(p._id, true, true)}
            onDecline={() => void run(p._id, false)}
          />
        </OnlyDeclineOnError>
      ) : (
        <div className="btn-row">
          <button type="button" aria-disabled={isDeciding} onClick={() => void run(p._id, true)} className="btn btn-primary">
            Approve
          </button>
          <button type="button" aria-disabled={isDeciding} onClick={() => void run(p._id, false)} className="btn btn-secondary">
            Decline
          </button>
        </div>
      )}
    </li>
  ));
  // In the one list, by its key: a card that went to another one would lose what is open in it.
  if (outcome)
    cards.splice(
      outcome.at,
      0,
      <li key="outcome">
        <PageMessage message={outcome.message} takesFocus />
      </li>,
    );

  return (
    <section className={`page ${isParent ? "page-columns" : ""}`}>
      <div className="page-head">
        <h1>Proposals</h1>
      </div>
      <PageMessage message={message} takesFocus />
      <div className="columns">
        {isParent && (
          <div className="col">
            <div className="section">
              <h2>Waiting for a Parent</h2>
              {pending?.entries.length === 0 && <Empty icon="proposals">Nothing is waiting.</Empty>}
              <ul aria-label="Waiting for a Parent" className="cards">
                {cards}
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
          <button type="button" aria-disabled={disabled} onClick={onDecline} className="btn btn-secondary">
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
