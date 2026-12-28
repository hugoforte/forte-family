import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { CANNOT_UNSEE, namesText, seenName, type ToShare } from "../lib/sharing";
import { FileView, useKeptFile } from "./FileView";
import { Section } from "./HealthFormPage";
import type { FromShare } from "./HealthSharing";
import { GoesAlong, SeenText } from "./SeenText";

// To share one kind of value or one record: what the others will see, and who
// they are. It is opened from where the record is.
export function HealthShare({ viewer }: { viewer: Doc<"members"> }) {
  const carried = useLocation().state as Partial<ToShare> | null;
  // Held by this page alone, and gone with it: the browser keeps no more with
  // the address than whose Health it was.
  const [about] = useState(() => (carried?.whose && carried.what && carried.of ? ({ whose: carried.whose, what: carried.what, of: carried.of } satisfies ToShare) : null));
  const navigate = useNavigate();
  useEffect(() => {
    if (about && carried?.what !== undefined) void navigate(".", { replace: true, state: { whose: about.whose } });
  }, [about, carried, navigate]);
  if (!about) return <Navigate to="/health/sharing" replace state={{ whose: carried?.whose }} />;
  return (
    <section className={`page ${about.what === "document" ? "page-columns" : ""}`}>
      <div className="page-head">
        <h1>Share</h1>
      </div>
      <ShowErrorMessage>
        <Content viewer={viewer} about={about} />
      </ShowErrorMessage>
    </section>
  );
}

type Shown = FunctionReturnType<typeof api.health.toShare>;

function Content({ viewer, about }: { viewer: Doc<"members">; about: ToShare }) {
  const shown = useQuery(api.health.toShare, { memberId: about.whose, what: about.what, of: about.of });
  if (!shown) {
    return (
      <>
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  if (about.what !== "document") {
    return <ShareForm viewer={viewer} about={about} shown={shown} />;
  }
  return (
    <div className="columns">
      <div className="col">
        <ShareForm viewer={viewer} about={about} shown={shown} />
      </div>
      <div className="col">
        <Section title="The file they can open">
          <OwnFile documentId={about.of} title={seenName(shown.seen)} />
        </Section>
      </div>
    </div>
  );
}

function OwnFile({ documentId, title }: { documentId: string; title: string }) {
  return (
    <div className="card gap-3">
      <FileView file={useKeptFile(documentId)} label={`The file of ${title}`} />
    </div>
  );
}

function ShareForm({ viewer, about: { whose, what, of }, shown }: { viewer: Doc<"members">; about: ToShare; shown: Shown }) {
  const { seen, version, people, isAsked } = shown;
  const isChild = viewer.role === "child";
  const add = useMutation(api.health.addShare);
  const navigate = useNavigate();
  const now = useNow();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // The record as the Member last looked at it here. What changes in it while
  // the page is open is shown, and not shared before they saw it.
  const [looked, setLooked] = useState(version);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // A Member who left while it was saving stays where they went.
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const toSharing = (from: FromShare) => void navigate("/health/sharing", { replace: true, state: from });
  const free = people.filter((person) => !person.isSharedWith);
  const withThem = free.filter(({ _id }) => picked.has(_id));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (withThem.length === 0) return setError("Choose who to share it with");
    if (looked !== version) {
      setLooked(version);
      return setError("This changed while you looked at it. Look at it again, then share it.");
    }
    setError(null);
    setPending(true);
    try {
      const { status } = await add({ memberId: whose, what, of, ...(version !== undefined && { version }), withIds: withThem.map(({ _id }) => _id) });
      if (!isShown.current) return;
      const names = namesText(withThem.map(({ name }) => name));
      toSharing({ whose, message: status === "proposed" ? `Sent to a Parent as a Proposal. ${names} can see it once a Parent says yes.` : `Shared with ${names}.` });
    } catch (err) {
      setError(userMessage(err));
      setPending(false);
    }
  }

  return (
    <>
      <Section title="What they will see">
        <ul aria-label="What they will see" className="list">
          <li>
            <SeenText seen={seen} now={now} />
          </li>
        </ul>
        <GoesAlong seen={seen} />
      </Section>
      {isAsked ? (
        <p className="notice m-0">
          You already asked a Parent about sharing this. It waits for their answer.{" "}
          <Link to="/health/sharing" replace state={{ whose } satisfies FromShare} className="text-link">
            Take it back under Sharing
          </Link>
        </p>
      ) : people.length === 0 ? (
        <p className="notice m-0">There is nobody to share it with. {isChild ? "Your Parents see your Health anyway, and no other Child has Access to Health." : "No other Member has Access to Health."}</p>
      ) : (
        <form onSubmit={submit} aria-label="Share" className="card gap-4">
          <fieldset disabled={pending} className="stack min-w-0 gap-1">
            <legend className="row-title">Share it with</legend>
            {people.map(({ _id, name, isSharedWith }) => (
              <label key={_id} className="check">
                <input
                  type="checkbox"
                  checked={isSharedWith || picked.has(_id)}
                  disabled={isSharedWith}
                  onChange={(e) => {
                    setError(null);
                    const next = new Set(picked);
                    if (e.target.checked) next.add(_id);
                    else next.delete(_id);
                    setPicked(next);
                  }}
                />
                <span className="min-w-0">
                  {name} {isSharedWith && <span className="meta">sees it already</span>}
                </span>
              </label>
            ))}
            {!isChild && free.length > 1 && (
              <div>
                <button type="button" onClick={() => setPicked(new Set(free.map(({ _id }) => _id)))} className="btn btn-quiet btn-inline">
                  Everyone in the Family today
                </button>
              </div>
            )}
          </fieldset>
          <ul className="bullets">
            <li>They can read it, and nothing else: not change it, and not share it with others.</li>
            {!isChild && <li>Whoever joins the Family later does not see it.</li>}
            <li>You can stop at any time, under Sharing in Health. {CANNOT_UNSEE}</li>
          </ul>
          {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
          <NoConnection saving={pending} />
          <div className="btn-row">
            <button type="submit" aria-disabled={pending} className="btn btn-primary btn-lg">
              {pending ? "Saving…" : isChild ? "Send to a Parent" : "Share"}
            </button>
            <button type="button" disabled={pending} onClick={() => void navigate(-1)} className="btn btn-secondary btn-lg">
              Cancel
            </button>
          </div>
          {isChild && <p className="meta">A Parent looks at it first. Nobody else sees it until a Parent says yes.</p>}
        </form>
      )}
    </>
  );
}
