import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { areaOf, type AreaMark } from "../design/area";
import { useAreas } from "../design/areas";
import { ChoreText, pointsText, YourPoints } from "../design/choresUi";
import { Empty } from "../design/Empty";
import { Icon, type IconName } from "../design/Icon";
import { PagePart, ShowNothingOnError, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { formatDay } from "../lib/time";
import { prefillFor } from "./ProgramCard";
import { TodayEvents } from "./TodayEvents";
import { Tonight } from "./Tonight";

// What waits for this Member, what comes next, and the way into each built
// Area. Every part loads and fails apart from the others (PagePart), and one
// of an Area a Parent turned Off for this Member is not shown.
export function Home({ viewer }: { viewer: Doc<"members"> }) {
  const now = useNow();
  const isParent = viewer.role === "parent";
  return (
    <section className="page page-home">
      <div className="page-head">
        <h1>Hi, {viewer.name.split(" ")[0]}</h1>
        <p className="lede">{formatDay(now)}</p>
      </div>
      {isParent ? (
        <WaitingForYou />
      ) : (
        <PagePart what="Your Chores" failed={(message) => <ChoresSection>{message}</ChoresSection>}>
          <YourChores memberId={viewer._id} />
        </PagePart>
      )}
      <ShowNothingOnError what="way to today's Events">
        <TodayEvents now={now} />
      </ShowNothingOnError>
      <ShowNothingOnError what="line of tonight's dinner">
        <Tonight now={now} />
      </ShowNothingOnError>
      <PagePart what="Your next workout" failed={(message) => <WorkoutSection>{message}</WorkoutSection>}>
        <NextWorkout memberId={viewer._id} />
      </PagePart>
      <div className="section home-areas">
        <h2>Areas</h2>
        <ul aria-label="Areas" className="grid-areas">
          <PagePart what="Chores and Rewards" failed={() => <AreaTile {...CHORES} />}>
            <ChoresTile viewer={viewer} />
          </PagePart>
          <PagePart what="Training" failed={() => <AreaTile {...TRAINING} />}>
            <TrainingTile memberId={viewer._id} />
          </PagePart>
          <ShowNothingOnError what="list of Areas">
            <OtherTiles />
          </ShowNothingOnError>
        </ul>
      </div>
      <Link to="/notifications" className="link-row short">
        Notifications on this device
        <span aria-hidden="true" className="chev">
          ›
        </span>
      </Link>
    </section>
  );
}

function SectionHead({ title, to, link }: { title: string; to: string; link: string }) {
  return (
    <div className="section-head">
      <h2>{title}</h2>
      <Link to={to}>{link}</Link>
    </div>
  );
}

// ---------- For a Parent: what only a Parent decides ----------

type Kind = { to: string; area: AreaMark; one: string; many: string };
const PROPOSALS: Kind = { to: "/proposals", area: "proposals", one: "Proposal", many: "Proposals" };
const TO_CONFIRM: Kind = { to: "/chores", area: "chores", one: "Chore to confirm", many: "Chores to confirm" };
const TO_GIVE: Kind = { to: "/chores/rewards", area: "rewards", one: "Reward to give", many: "Rewards to give" };

function WaitingForYou() {
  return (
    <div className="section home-main">
      <h2>Waiting for you</h2>
      <div className="stat-row">
        <PagePart what="count of waiting Proposals" failed={() => <Stat {...PROPOSALS} failed />}>
          <ProposalsWaiting />
        </PagePart>
        <PagePart what="count of Chores to confirm" failed={() => <Stat {...TO_CONFIRM} failed />}>
          <ChoresToConfirm />
        </PagePart>
        <PagePart what="count of Rewards to give" failed={() => <Stat {...TO_GIVE} failed />}>
          <RewardsToGive />
        </PagePart>
      </div>
    </div>
  );
}

function ProposalsWaiting() {
  const pending = useQuery(api.proposals.pending, {});
  return <Stat {...PROPOSALS} count={pending?.entries.length} more={pending?.more} />;
}

function ChoresToConfirm() {
  const list = useQuery(api.chores.list, {});
  return <Stat {...TO_CONFIRM} count={list?.chores.filter((c) => c.status === "done").length} />;
}

function RewardsToGive() {
  const list = useQuery(api.rewards.list, {});
  return <Stat {...TO_GIVE} count={list?.waiting.length} />;
}

// How many of one kind wait, as the way to them. It has its place, and leads
// there, also while it counts and when it could not.
function Stat({ to, area, one, many, count, more = false, failed = false }: Kind & { count?: number; more?: boolean; failed?: boolean }) {
  return (
    <Link to={to} data-area={area} className={`stat ${count === 0 ? "is-zero" : ""}`}>
      {count === undefined ? (
        <>
          <span aria-hidden="true" className="num">
            {failed ? "–" : "…"}
          </span>
          <span className="sr-only">{failed ? "Could not count" : "Counting"}</span>
        </>
      ) : (
        <span className="num">
          {count}
          {more && "+"}
        </span>
      )}{" "}
      <span className="lbl">{count === 1 && !more ? one : many}</span>
    </Link>
  );
}

// ---------- For a Child: their Points, and the Chores they can do ----------

function ChoresSection({ children }: { children: ReactNode }) {
  return (
    <div className="section home-main">
      <SectionHead title="Your Chores" to="/chores" link="All Chores" />
      {children}
    </div>
  );
}

function YourChores({ memberId }: { memberId: Id<"members"> }) {
  const list = useQuery(api.chores.list, {});
  const markDone = useMutation(api.chores.markDone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // The button pressed goes with its Chore, before or after the answer comes.
  // The keyboard and a screen reader then go on from what came of it, and the
  // page stays where it is. Before the page is painted: a key pressed right
  // after that finds the focus there.
  const [pressed, setPressed] = useState<Id<"chores"> | null>(null);
  const gone = !list?.chores.some((c) => c._id === pressed && c.status === "open");
  const outcome = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (gone && (document.activeElement === null || document.activeElement === document.body)) outcome.current?.focus({ preventScroll: true });
  }, [message, error, gone]);

  if (!list) {
    return (
      <ChoresSection>
        <p className="meta">Loading…</p>
      </ChoresSection>
    );
  }
  const mine = list.points.find((p) => p.memberId === memberId);
  const toDo = list.chores.filter((c) => c.status === "open" && (c.assigneeId === undefined || c.assigneeId === memberId));

  async function done(choreId: Id<"chores">) {
    if (busy) return;
    setPressed(choreId);
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await markDone({ choreId });
      setMessage(result.status === "proposed" ? "Sent to a Parent as a Proposal." : "Marked done. A Parent confirms it.");
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {mine && <YourPoints points={mine.points} />}
      <ChoresSection>
        {error && <p ref={outcome} role="alert" tabIndex={-1} className="form-msg alert-msg">{error}</p>}
        {message && <p ref={outcome} role="status" tabIndex={-1} className="form-msg status-msg">{message}</p>}
        {toDo.length === 0 ? (
          <Empty icon="chores">No Chores to do.</Empty>
        ) : (
          <ul aria-label="Your Chores" className="list">
            {toDo.map((c) => (
              <li key={c._id} className="py-3">
                <div className="row-main">
                  <ChoreText c={c} />
                </div>
                {/* Not disabled while busy: that would take the focus from it. */}
                <button type="button" aria-disabled={busy} aria-label={`Done: ${c.title}`} className="btn btn-primary" onClick={() => void done(c._id)}>
                  Done
                </button>
              </li>
            ))}
          </ul>
        )}
      </ChoresSection>
    </>
  );
}

// ---------- The next workout of the Member's Program ----------

function WorkoutSection({ children }: { children: ReactNode }) {
  return (
    <div className="section home-side" data-area="training">
      <SectionHead title="Next workout" to="/training" link="Training" />
      {children}
    </div>
  );
}

// Nothing for a Member who follows no Program, so not that it loads either.
function NextWorkout({ memberId }: { memberId: Id<"members"> }) {
  const enrollment = useQuery(api.programs.get, { memberId });
  if (!enrollment) return null;
  const { next, unit } = enrollment;
  return (
    <WorkoutSection>
      <div className="card">
        <div className="min-w-0">
          <p className="row-title">{next.title}</p>
          <p className="meta">{next.exercises.map((l) => `${l.name} ${l.weight} ${unit}`).join(" · ")}</p>
        </div>
        <Link to="/training" state={{ log: prefillFor(memberId, enrollment) }} className="btn btn-primary">
          Log this workout
        </Link>
      </div>
    </WorkoutSection>
  );
}

// ---------- The Areas ----------

type Area = { to: string; icon: IconName; name: string; about?: string };
const CHORES: Area = { to: "/chores", icon: "chores", name: "Chores and Rewards" };
const TRAINING: Area = { to: "/training", icon: "training", name: "Training", about: "Workouts and Programs" };

function ChoresTile({ viewer }: { viewer: Doc<"members"> }) {
  const list = useQuery(api.chores.list, {});
  const about = () => {
    if (!list) return undefined;
    if (viewer.role === "parent") return `${list.chores.filter((c) => c.status === "done").length} to confirm`;
    return pointsText(list.points.find((p) => p.memberId === viewer._id)?.points ?? 0);
  };
  return <AreaTile {...CHORES} about={about()} />;
}

// Asks for the Program only to learn whether the Member may see Training.
function TrainingTile({ memberId }: { memberId: Id<"members"> }) {
  useQuery(api.programs.get, { memberId });
  return <AreaTile {...TRAINING} />;
}

// The Areas that have no tab. The same words for everyone, always: a count here
// could be read over someone's shoulder.
function OtherTiles() {
  return useAreas().map((area) => <AreaTile key={area.to} {...area} />);
}

function AreaTile({ to, icon, name, about }: Area) {
  return (
    <li>
      <Link to={to} data-area={areaOf(to)} className="area-tile">
        <Icon name={icon} />
        <span className="name">{name}</span> <span className="sub">{about}</span>
      </Link>
    </li>
  );
}
