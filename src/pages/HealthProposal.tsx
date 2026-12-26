import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { kindName, valueText } from "../lib/health";
import { formatWhenInYears } from "../lib/time";

type Change = NonNullable<FunctionReturnType<typeof api.health.proposed>>;

// What a Parent decides about a Child's Health. The Proposal's own words name
// the kind of record only, so the record itself is read when the Parent opens
// it, and can be approved only once it is in sight.
export function HealthProposal({
  proposalId,
  unit,
  disabled,
  onApproveSeen,
  onDecline,
}: {
  proposalId: Id<"proposals">;
  unit: WeightUnit;
  disabled: boolean;
  onApproveSeen: () => void;
  onDecline: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Not useQuery, which throws: a Proposal whose record cannot load can still
  // be declined.
  const queries = useMemo((): RequestForQueries => (open ? { change: { query: api.health.proposed, args: { proposalId } } } : {}), [open, proposalId]);
  const change = useQueries(queries).change as Change | null | undefined | Error;

  // The button that opened it is gone, so what it opened takes the focus.
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) shown.current?.focus();
  }, [open]);

  const ready = change !== undefined && change !== null && !(change instanceof Error);
  if (change instanceof Error && !(change instanceof ConvexError)) console.error("The record of a Proposal could not load:", change);
  return (
    <>
      {open && (
        <div ref={shown} tabIndex={-1} role="group" aria-label="What this is about" className="card secondary compact">
          {change === undefined ? (
            <p role="status" className="meta">Loading…</p>
          ) : change === null ? (
            <p className="meta">The record changed or went since. This can only be declined.</p>
          ) : change instanceof Error ? (
            <p role="alert" className="refusal">{change instanceof ConvexError ? userMessage(change) : "The record could not load."}</p>
          ) : (
            <ChangeText change={change} unit={unit} />
          )}
        </div>
      )}
      <div className="btn-row">
        {open ? (
          <button type="button" disabled={disabled || !ready} onClick={onApproveSeen} className="btn btn-primary">
            Approve
          </button>
        ) : (
          <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="btn btn-primary">
            See the record
          </button>
        )}
        <button type="button" disabled={disabled} onClick={onDecline} className="btn btn-secondary">
          Decline
        </button>
      </div>
    </>
  );
}

function ChangeText({ change: { kind, now, then }, unit }: { change: Change; unit: WeightUnit }) {
  const today = useNow();
  const record = (what: string, o: NonNullable<Change["now"]>) => (
    <div>
      <p className="meta">{what}</p>
      <p className="row-title">
        {kindName(kind)} {valueText({ kind, ...o }, unit)}
      </p>
      <p className="meta">{formatWhenInYears(o.at, today)}</p>
    </div>
  );
  return (
    <>
      {now && record(then ? "It is now" : "This would be deleted", now)}
      {then && record(now ? "It would become" : "This would be added", then)}
    </>
  );
}
