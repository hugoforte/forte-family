import { useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { TaskShownTo } from "../../convex/lib/taskRules";
import { ShowErrorMessage } from "../design/notices";
import { NoteText } from "./NoteText";

// The Note that a Proposal is about, once somebody asks for it: its summary does not say
// what the Note is, and somebody else may look on.
export function NoteProposal({ proposalId, isMine = false }: { proposalId: string; isMine?: boolean }) {
  const [isShown, setIsShown] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={isShown} onClick={() => setIsShown(!isShown)} className="btn btn-quiet btn-accent">
        {isShown ? "Hide it" : "Read it"}
      </button>
      {isShown && (
        <ShowErrorMessage>
          <Asked proposalId={proposalId} isMine={isMine} />
        </ShowErrorMessage>
      )}
    </>
  );
}

// Only a Child asks, so "owner" is that Child and the Parents.
const seenBy = (shownTo: TaskShownTo, isMine: boolean) => (shownTo === "everyone" ? "Everyone" : isMine ? "Only you and your Parents" : "This Child and the Parents");

function Asked({ proposalId, isMine }: { proposalId: string; isMine: boolean }) {
  const asked: FunctionReturnType<typeof api.notes.asked> | undefined = useQuery(api.notes.asked, { proposalId });
  if (!asked) return <p role="status" className="meta">Loading…</p>;
  return (
    <div role="group" aria-label="The Note" className="section">
      <p dir="auto" className="row-title">{asked.title}</p>
      <NoteText text={asked.text} />
      <p className="meta">Seen by: {seenBy(asked.shownTo, isMine)}</p>
    </div>
  );
}
