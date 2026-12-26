import { useMemo } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { usePaginatedQuery, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { Empty } from "../design/Empty";
import { ShowErrorMessage, useNow } from "../design/notices";
import { useAsked, WhileConnected } from "../design/WhileConnected";
import { kindName, valueText } from "../lib/health";
import { formatDate, formatWhenInYears } from "../lib/time";
import { FileView, useSharedFile } from "./FileView";
import { SeenText } from "./SeenText";

type Shared = FunctionReturnType<typeof api.health.shared>;

const PAGE = 20;

// One record that another Member shares with this one, to read. It asks by the
// share alone, so it can open nothing else of theirs.
export function HealthShared({ viewer }: { viewer: Doc<"members"> }) {
  // An id, which says nothing of whose it is or what.
  const shareId = (useLocation().state as { shareId?: string } | null)?.shareId;
  if (!shareId) return <Navigate to="/health/sharing" replace />;
  return (
    <section className="page not-printed">
      <div className="page-head">
        <h1>Shared with you</h1>
      </div>
      <ShowErrorMessage>
        <WhileConnected>
          <Content key={shareId} shareId={shareId} unit={viewer.weightUnit ?? "kg"} />
        </WhileConnected>
      </ShowErrorMessage>
    </section>
  );
}

function Content({ shareId, unit }: { shareId: string; unit: WeightUnit }) {
  const now = useNow();
  const asked = useAsked();
  // Not useQuery, which throws: what is on the page goes in the same moment.
  const queries = useMemo((): RequestForQueries => ({ shared: { query: api.health.shared, args: { shareId, asked } } }), [shareId, asked]);
  const shared = useQueries(queries).shared as Shared | undefined | Error;
  if (shared instanceof ConvexError) return <Stopped />;
  if (shared instanceof Error) throw shared;
  if (!shared) return <p role="status" className="meta">Loading…</p>;
  const { owner, since, seen } = shared;
  return (
    <>
      <p className="lede">
        {owner} shares this with you since {formatDate(since, now)}. You can read it, and nothing else.
      </p>
      {seen.what === "kind" ? (
        <Values shareId={shareId} kind={seen.kind} owner={owner} since={formatDate(since, now)} unit={unit} now={now} />
      ) : (
        <ul aria-label="Shared with you" className="list">
          <li>
            <SeenText seen={seen} now={now} />
          </li>
        </ul>
      )}
      {seen.what === "document" && <TheirFile shareId={shareId} title={seen.title} />}
    </>
  );
}

const Stopped = () => (
  <div className="card warn">
    <p role="alert" className="meta">
      <strong className="row-title">This is not shared with you now.</strong> Its Owner stopped sharing it or deleted it, or you took it off your list.
    </p>
    <Link to="/health/sharing" className="btn btn-secondary btn-block">
      Back to Sharing
    </Link>
  </div>
);

function TheirFile({ shareId, title }: { shareId: string; title: string }) {
  return (
    <div className="card gap-3">
      <FileView file={useSharedFile(shareId)} label={`The file of ${title}`} canSave={false} />
    </div>
  );
}

// No chart, no Baseline and no Alert: those take in more than what is shared.
function Values({ shareId, kind, owner, since, unit, now }: { shareId: string; kind: string; owner: string; since: string; unit: WeightUnit; now: number }) {
  const { results, status, loadMore } = usePaginatedQuery(api.health.sharedObservations, { shareId }, { initialNumItems: PAGE });
  return (
    <div className="section gap-3">
      <h2>{kindName(kind)}</h2>
      {status === "LoadingFirstPage" ? (
        <p role="status" className="meta">Loading…</p>
      ) : results.length === 0 ? (
        <Empty icon="health">{`Nothing yet. What ${owner} adds from ${since} on is listed here.`}</Empty>
      ) : (
        <ul aria-label={kindName(kind)} className="list">
          {results.map((o) => (
            <li key={o._id}>
              <span className="row-main">{formatWhenInYears(o.at, now)}</span>
              <strong className="number">{valueText({ kind, value: o.value, second: o.second }, unit)}</strong>
            </li>
          ))}
        </ul>
      )}
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <button type="button" aria-disabled={status === "LoadingMore"} className="btn btn-secondary btn-block" onClick={() => loadMore(PAGE)}>
          {status === "LoadingMore" ? "Loading…" : "Show older values"}
        </button>
      )}
    </div>
  );
}
