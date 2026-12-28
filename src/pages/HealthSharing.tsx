import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { SharedWhat } from "../../convex/lib/shareRules";
import { PageMessage, type Message, type Notify } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection, type Person } from "../design/healthUi";
import { PagePart, ShowErrorMessage, useNow } from "../design/notices";
import { useAsked, WhileConnected } from "../design/WhileConnected";
import { userMessage } from "../lib/errors";
import { CANNOT_UNSEE, namesText, seenName, type ToShare } from "../lib/sharing";
import { formatDate } from "../lib/time";
import { Section } from "./HealthFormPage";
import { ToProposals } from "./HealthVisits";
import { nameOf, useWhose, WhoseHealth, WhoSees } from "./ObservationFields";
import { SeenText } from "./SeenText";
import { TakeBackAsk } from "./TakeBackAsk";

// What the form to share hands over when it closes: whose it was, and with whom
// it is shared, but not what. The browser keeps it with the address.
export type FromShare = { whose: string; message?: string };

type Shares = FunctionReturnType<typeof api.health.shares>;
type SharedOne = Shares["shares"][number];
type With = SharedOne["with"][number];

// Both ways in one place: what a Member shares of their Health, with whom and
// since when, and what others share with them.
export function HealthSharing({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Sharing</h1>
      </div>
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const people = useQuery(api.health.people, {});
  const carried = useLocation().state as Partial<FromShare> | null;
  const [whose, setWhose] = useWhose();
  const [message, setMessage] = useState<Message | null>(carried?.message ?? null);
  // The message is taken over once, or a reload would say it again.
  const navigate = useNavigate();
  useEffect(() => {
    if (carried?.message !== undefined) void navigate(".", { replace: true, state: { whose } });
  }, [carried, whose, navigate]);
  if (!people) {
    return (
      <>
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  if (people.length === 0) return <p role="alert" className="refusal">No Access to Health</p>;
  const person = people.find((p) => p._id === whose) ?? people[0];
  return (
    <>
      {people.length > 1 && (
        <WhoseHealth
          people={people}
          person={person}
          onPick={(id) => {
            setWhose(id);
            setMessage(null);
          }}
        />
      )}
      <PageMessage message={message} takesFocus />
      <NoConnection />
      <div className="columns">
        <div className="col">
          <PagePart key={person._id} what="What is shared" failed={(text) => text}>
            <SharedBy viewer={viewer} person={person} people={people} notify={setMessage} />
          </PagePart>
          <WhoSees viewer={viewer} person={person} people={people} />
        </div>
        {person.isMe && (
          <div className="col not-printed">
            <Section title="Shared with you">
              <WhileConnected>
                <PagePart what="What is shared with you" failed={(text) => text}>
                  <SharedWithMe notify={setMessage} />
                </PagePart>
              </WhileConnected>
            </Section>
          </div>
        )}
      </div>
    </>
  );
}

function SharedBy({ viewer, person, people, notify }: { viewer: Doc<"members">; person: Person; people: Person[]; notify: Notify }) {
  const now = useNow();
  const found = useQuery(api.health.shares, { memberId: person._id });
  const isChild = viewer.role === "child";
  if (!found) return <p role="status" className="meta">Loading…</p>;
  const { shares, asked } = found;
  const name = nameOf(person, people);
  const title = person.isMe ? "What you share" : `What ${name} shares`;
  return (
    <>
      {asked.length > 0 && (
        <Section title={isChild ? "Waiting for a Parent" : `${name} asked to share`}>
          <ul aria-label="Asked for" className="list">
            {asked.map((ask) => (
              <li key={ask.proposalId}>
                <SeenText seen={ask.seen} now={now} />
                <p className="note w-full">With {namesText(ask.with)}</p>
                {isChild ? <TakeBackAsk proposalId={ask.proposalId} name={`${seenName(ask.seen)} with ${namesText(ask.with)}`} onTakenBack={notify} /> : <ToProposals />}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={title}>
        {shares.length === 0 ? (
          <Empty icon="health">{person.isMe ? "You share nothing of your Health." : `${name} shares nothing.`}</Empty>
        ) : (
          <ul aria-label={title} className="list">
            {shares.map((one) => (
              <SharedRow key={`${one.seen.what} ${one.of}`} one={one} person={person} now={now} notify={notify} />
            ))}
          </ul>
        )}
        <p className="meta">
          {person.isMe
            ? "To share something, press Share beside it: at a Visit, a Medication or a report, or at one kind of value under Trends. Nothing is shared by itself."
            : `Only ${name} can ask to share something of theirs, and a Parent says yes. You can stop it here.`}
        </p>
      </Section>
    </>
  );
}

// One record that is shared, and everyone who sees it.
function SharedRow({ one: { of, seen, with: withThem }, person, now, notify }: { one: SharedOne; person: Person; now: number; notify: Notify }) {
  const stop = useMutation(api.health.stopShare);
  const [stopping, setStopping] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const what = seenName(seen);

  function stopFor(those: With[]) {
    if (stopping.length > 0) return;
    const names = namesText(those.map(({ name }) => name));
    if (!those.every(isEnded) && !window.confirm(`Stop sharing this with ${names}? It leaves their app at once. ${CANNOT_UNSEE}`)) return;
    setError(null);
    setStopping(those.map(({ shareId }) => shareId));
    Promise.all(those.map(({ shareId }) => stop({ shareId })))
      .then(() => notify(`No longer shared with ${names}.`))
      .catch((err: unknown) => setError(userMessage(err)))
      .finally(() => setStopping([]));
  }

  return (
    <li>
      <SeenText seen={seen} now={now} />
      <ul aria-label={`Who sees ${what}`} className="shared-with">
        {withThem.map((other) => (
          <li key={other.shareId}>
            <div className="row-main">
              <p className="note">{other.name}</p>
              <p className="meta">
                Since {formatDate(other.since, now)}
                {other.by && `, ${other.by} said yes`}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {isEnded(other) && person.isMe && (
                <Link to="/health/share" state={{ whose: person._id, what: seen.what as SharedWhat, of } satisfies ToShare} aria-label={`Share ${what} again`} className="btn btn-quiet btn-accent">
                  Share again
                </Link>
              )}
              <button
                type="button"
                aria-disabled={stopping.length > 0}
                aria-label={`${isEnded(other) ? "Take off the list:" : "Stop sharing"} ${what} with ${other.name}`}
                onClick={() => stopFor([other])}
                className="btn btn-danger"
              >
                {stopping.includes(other.shareId) ? "Stopping…" : isEnded(other) ? "Take off" : "Stop"}
              </button>
            </div>
            {other.state !== "seen" && <p className="note w-full">{restsText(other, person)}</p>}
          </li>
        ))}
      </ul>
      {withThem.length > 1 && (
        <button type="button" aria-disabled={stopping.length > 0} aria-label={`Stop sharing ${what} with everyone`} onClick={() => stopFor(withThem)} className="btn btn-danger btn-inline">
          Stop for everyone
        </button>
      )}
      {stopping.length > 0 && (
        <div className="w-full">
          <NoConnection saving="No connection, so it is still shared. It stops as soon as there is one: keep this page open." />
        </div>
      )}
      {error && <p role="alert" className="form-msg alert-msg w-full">{error}</p>}
    </li>
  );
}

// It opens nothing any more, and is on the list for its Owner to read so.
const isEnded = ({ state }: With): boolean => state === "restored" || state === "takenOff";

// Why the other Member does not see it now.
function restsText({ name, state }: With, person: Person): string {
  // Kind to a Child who shares: it is no verdict on them.
  if (state === "takenOff") return `${name} does not have this on their list any more. Anyone can tidy their list: it says nothing about what was shared.${person.isMe ? " You can share it again." : ""}`;
  if (state === "restored") return `${name} does not see it. It ended when the app was restored from a Backup, or set back to an earlier version.`;
  if (state === "theirAccessIsOff") return `${name} does not see it while their Access to Health is Off.`;
  return `${name} does not see it while the Access to Health of ${person.name} is Off.`;
}

function SharedWithMe({ notify }: { notify: Notify }) {
  const now = useNow();
  const asked = useAsked();
  const shared = useQuery(api.health.sharedWithMe, { asked });
  const leave = useMutation(api.health.leaveShare);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [error, setError] = useState<{ shareId: string; text: string } | null>(null);

  function takeOff(shareId: string, owner: string, what: string) {
    if (leaving !== null) return;
    if (!window.confirm(`Take ${what} of ${owner} off your list? You no longer see it, and ${owner} sees that it is off your list. They can share it with you again.`)) return;
    setError(null);
    // The same words twice are news both times.
    notify("");
    setLeaving(shareId);
    leave({ shareId })
      .then(() => notify(`Off your list: ${what} of ${owner}.`))
      .catch((err: unknown) => setError({ shareId, text: userMessage(err) }))
      .finally(() => setLeaving(null));
  }

  if (!shared) return <p role="status" className="meta">Loading…</p>;
  if (shared.length === 0) return <Empty icon="health">Nobody shares anything with you.</Empty>;
  return (
    <>
      <ul aria-label="Shared with you" className="list">
        {shared.map(({ shareId, owner, since, seen }) => (
          <li key={shareId}>
            <SeenText seen={seen} now={now} />
            <div className="flex flex-wrap gap-1">
              {(seen.what === "kind" || seen.what === "document") && (
                <Link to="/health/shared" state={{ shareId }} aria-label={`Open ${seenName(seen)} of ${owner}`} className="btn btn-quiet btn-accent">
                  Open
                </Link>
              )}
              <button
                type="button"
                aria-disabled={leaving !== null}
                aria-label={leaving === shareId ? undefined : `Take off my list: ${seenName(seen)} of ${owner}`}
                onClick={() => takeOff(shareId, owner, seenName(seen))}
                className="btn btn-quiet"
              >
                {leaving === shareId ? "Taking it off…" : "Take off my list"}
              </button>
            </div>
            <p className="meta w-full">
              {owner} shares this with you since {formatDate(since, now)}
            </p>
            {error?.shareId === shareId && <p role="alert" className="form-msg alert-msg w-full">{error.text}</p>}
          </li>
        ))}
      </ul>
      <p className="meta">You can read these, and nothing else. They are not in your own lists, and are not printed from here.</p>
    </>
  );
}
