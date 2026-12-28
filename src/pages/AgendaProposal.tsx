import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { ShowErrorMessage } from "../design/notices";
import { askedText } from "./openAgenda";

// What somebody wrote for the Family Meeting, once the Parent who decides it asks for it:
// the summary of the Proposal does not say it, and a sibling may look on.
export function AgendaProposal({ proposalId }: { proposalId: string }) {
  const [isShown, setIsShown] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={isShown} onClick={() => setIsShown(!isShown)} className="btn btn-quiet btn-accent">
        {isShown ? "Hide it" : "Read it"}
      </button>
      {isShown && (
        <ShowErrorMessage>
          <Asked proposalId={proposalId} />
        </ShowErrorMessage>
      )}
    </>
  );
}

function Asked({ proposalId }: { proposalId: string }) {
  const asked = useQuery(api.meetings.asked, { proposalId });
  if (!asked) return <p role="status" className="meta">Loading…</p>;
  return (
    <div role="group" aria-label="What was written" className="section">
      <p dir="auto" className="event-text">{asked.text}</p>
      <p className="meta">{askedText(asked)}</p>
      {asked.byAgent && <p className="meta">An Agent sent these words. Once you say yes, everyone in the Family can read them, and that an Agent put them there.</p>}
      {asked.was !== undefined && (
        <>
          <p className="meta">Now it says:</p>
          <p dir="auto" className="event-text">{asked.was}</p>
        </>
      )}
    </div>
  );
}
