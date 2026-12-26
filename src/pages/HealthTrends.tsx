import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { BASELINE_DAYS, DAYS_FOR_BASELINE, dayValues, hasBaseline } from "../../convex/lib/healthRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { Chart } from "../design/Chart";
import { Empty } from "../design/Empty";
import { Alerts, HealthNav, NoConnection, useRecent, type Person, type Recent, type ToTrends } from "../design/healthUi";
import { PagePart, ShowErrorMessage, useNow } from "../design/notices";
import { kindName, valueText } from "../lib/health";
import { agoText, deviceTimeZone, formatDate, formatWhenInYears, noonOf, startOfDay } from "../lib/time";
import { changeText, chartSentence, drawn, linesOf, linesThrough, rangesText, spreadOf, stepsOf, unitOf } from "../lib/trends";
import { nameOf, readerOf, WhoseHealth } from "./ObservationFields";
import { ShareLink } from "./ShareLink";

type Trend = FunctionReturnType<typeof api.health.trend>;

const RANGES = [
  { days: 30, name: "30 days", within: "the last 30 days" },
  { days: 90, name: "90 days", within: "the last 90 days" },
  { days: 365, name: "A year", within: "the last year" },
];
// Above so many points the line goes through the value of each day.
const EACH_POINT = 120;
const PAGE = 20;
const HOUR = 60 * 60_000;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

// One kind of Observation over time, with the Member's Baseline as a band.
export function HealthTrends({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Trends</h1>
      </div>
      <ShowErrorMessage>
        <TrendsContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function TrendsContent({ viewer }: { viewer: Doc<"members"> }) {
  const people = useQuery(api.health.people, {});
  const carried = useLocation().state as Partial<ToTrends> | null;
  const [whose, setWhose] = useState(carried?.whose);
  // Which kind and how far back is kept by this page only. Whose stays with
  // the address, for the way back to the same Health: an id says nothing of it.
  const [kind, setKind] = useState(carried?.kind);
  const [range, setRange] = useState<number>();
  const navigate = useNavigate();
  useEffect(() => {
    if (carried?.kind !== undefined || carried?.whose !== whose) void navigate(".", { replace: true, state: { whose } });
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
      <HealthNav whose={person._id} />
      {people.length > 1 && <WhoseHealth people={people} person={person} onPick={setWhose} />}
      <NoConnection />
      <KindsOf key={person._id} viewer={viewer} person={person} people={people} kind={kind} onKind={setKind} range={range} onRange={setRange} />
    </>
  );
}

function KindsOf({
  viewer,
  person,
  people,
  kind: picked,
  onKind,
  range: pickedRange,
  onRange,
}: {
  viewer: Doc<"members">;
  person: Person;
  people: Person[];
  kind: string | undefined;
  onKind: (kind: string) => void;
  range: number | undefined;
  onRange: (days: number) => void;
}) {
  const now = useNow();
  // "Try again" goes with its press: what comes in its place takes the focus,
  // unless the Member gave it to something else by then.
  const isAgain = useRef(false);
  const takeFocus = useCallback((place: HTMLElement | null) => {
    if (isAgain.current && document.activeElement === document.body) place?.focus();
  }, []);
  const latest = useQuery(api.health.latest, { memberId: person._id });
  const recent = useRecent(viewer, person, now);
  if (!latest) return <p role="status" className="meta">Loading…</p>;
  if (latest.length === 0) {
    return (
      <>
        <Empty icon="health">Nothing added yet. A trend starts with the second Observation of a kind.</Empty>
        <Link to="/health/add" state={{ whose: person._id }} className="btn btn-primary btn-block">
          Add an Observation
        </Link>
      </>
    );
  }

  const newest = latest.find((o) => o.kind === picked) ?? latest[0];
  const { kind } = newest;
  // A Height is measured a few times a year.
  const range = RANGES.find(({ days }) => days === (pickedRange ?? (kind === "height" ? 365 : 90)))!;
  const of = person.isMe ? "" : ` for ${nameOf(person, people)}`;
  const unit: WeightUnit = viewer.weightUnit ?? "kg";
  const only: Recent | Error | undefined = recent instanceof Map ? new Map([...recent].filter(([k]) => k === kind)) : recent;
  const alerts = <Alerts title={`Alerts${of}`} recent={only} reader={readerOf(viewer, person, people)} unit={unit} />;
  return (
    <>
      <div role="group" aria-label="Which kind" className="seg">
        {latest.map((o) => (
          <button
            key={o.kind}
            type="button"
            aria-pressed={o.kind === kind}
            onClick={() => {
              isAgain.current = false;
              onKind(o.kind);
            }}
          >
            {kindName(o.kind)}
          </button>
        ))}
      </div>
      <PagePart
        key={kind}
        what="The trend"
        failed={(text, again) => (
          <>
            {text}
            <button
              ref={takeFocus}
              type="button"
              onClick={() => {
                isAgain.current = true;
                again();
              }}
              className="btn btn-secondary btn-inline"
            >
              Try again
            </button>
            {alerts}
          </>
        )}
      >
        <TrendOfKind
          title={`${kindName(kind)}${of}`}
          kind={kind}
          person={person}
          isChild={!person.isMe || viewer.role === "child"}
          range={range}
          onRange={onRange}
          newest={newest}
          recent={recent}
          unit={unit}
          now={now}
          alerts={alerts}
          takeFocus={takeFocus}
        />
      </PagePart>
    </>
  );
}

type Shown = {
  title: string;
  kind: string;
  person: Person;
  isChild: boolean;
  range: (typeof RANGES)[number];
  onRange: (days: number) => void;
  newest: FunctionReturnType<typeof api.health.latest>[number];
  recent: Recent | Error | undefined;
  unit: WeightUnit;
  now: number;
  alerts: ReactNode;
  takeFocus: (place: HTMLElement | null) => void;
};

function TrendOfKind(shown: Shown) {
  const { title, kind, person, range, onRange, unit, now, alerts, takeFocus } = shown;
  const since = startOfDay(now, range.days - 1);
  const trend = useQuery(api.health.trend, { memberId: person._id, kind, since });
  return (
    <div className="columns">
      <div className="col">
        <div className="card">
          <div className="section-head">
            <h2 ref={takeFocus} tabIndex={-1}>
              {title}
            </h2>
            <div role="group" aria-label="How far back" className="chips">
              {RANGES.map(({ days, name }) => (
                <button key={days} type="button" aria-pressed={days === range.days} onClick={() => onRange(days)} className={`btn ${days === range.days ? "btn-primary" : "btn-secondary"}`}>
                  {name}
                </button>
              ))}
            </div>
          </div>
          {trend ? <Drawn {...shown} since={since} trend={trend} /> : <p role="status" className="meta chart-wait">Loading…</p>}
        </div>
        {alerts}
      </div>
      <div className="col">
        <div className="section gap-3">
          <div className="section-head">
            <h2>Observations</h2>
          </div>
          {trend ? <Values key={range.days} kind={kind} trend={trend} within={range.within} unit={unit} now={now} /> : <p role="status" className="meta">Loading…</p>}
        </div>
        {person.isMe && (
          <div>
            <ShareLink about={{ whose: person._id, what: "kind", of: kind }} name={kindName(kind)} isInline />
            <p className="meta">From now on, with whom you choose. Nothing from before goes along.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Drawn({ kind, isChild, range, newest, recent, unit, now, since, trend }: Shown & { since: number; trend: Trend }) {
  const { points, every } = trend;
  const of = recent instanceof Map ? recent.get(kind) : undefined;
  const baseline = of?.baseline;
  if (points.length === 0) {
    return (
      <div className="chart-wait">
        <Empty icon="health">
          Nothing in {range.within}. The latest, {valueText(newest, unit)}, is from {formatDate(newest.at, now)}.
        </Empty>
      </div>
    );
  }

  const [first, last] = [points[0], points[points.length - 1]];
  const byDay = points.length > EACH_POINT;
  const drawnPoints = byDay ? dayValues(kind, points, deviceTimeZone()).map((d) => ({ ...d, at: noonOf(d.day) })) : points;
  // To the end of today, or to a value that is dated a little ahead.
  const span = { from: since, to: Math.max(startOfDay(now, -1), last.at) };
  const inUnit = ({ low, high }: { low: number; high: number }) => ({ low: drawn(kind, low, unit), high: drawn(kind, high, unit) });
  return (
    <>
      <Chart
        says={chartSentence(kind, points, baseline, unit, now)}
        lines={linesThrough(kind, drawnPoints, unit)}
        bands={baseline ? [baseline.value, ...(baseline.second ? [baseline.second] : [])].map(inUnit) : []}
        span={span}
        // The Baseline is of these days, so a year does not have it all along.
        usual={{ from: startOfDay(now, BASELINE_DAYS - 1), to: span.to }}
        steps={stepsOf(kind, unit)}
        unit={unitOf(kind, unit)}
        marksOf={(axis) => linesOf(kind, axis)}
        dates={[formatDate(since, now), formatDate((since + startOfDay(now, 0)) / 2, now), "Today"]}
      />
      {points.length === 1 && <p className="meta">One Observation so far. A line starts with the second.</p>}
      {byDay && <p className="meta">The line goes through one value for each day: {kind === "sleep" ? "the longest" : "the middle one"} where there are several.</p>}
      <dl className="kv">
        <div>
          <dt>Latest</dt>
          <dd>
            {valueText({ kind, ...last }, unit)}, {agoText(last.at, now)}
          </dd>
        </div>
        {points.length > 1 && (
          <>
            <div>
              <dt>Change</dt>
              <dd>
                {changeText(kind, first, last, unit)} since {formatDate(first.at, now)}
              </dd>
            </div>
            <div>
              <dt>Lowest to highest</dt>
              <dd>{capital(rangesText(kind, spreadOf(points), unit))}</dd>
            </div>
          </>
        )}
        {hasBaseline(kind, isChild) && (
          <div>
            <dt>
              {baseline && <span aria-hidden="true" className="band-key" />}
              Baseline
            </dt>
            <dd>
              {recent instanceof Error
                ? "Could not load"
                : !recent
                  ? "Loading…"
                  : baseline
                    ? capital(rangesText(kind, baseline, unit))
                    : `Not yet: ${of?.days.length ?? 0} of the ${DAYS_FOR_BASELINE} days it needs`}
            </dd>
          </div>
        )}
      </dl>
      {baseline && (
        <p className="meta">
          The Baseline is the usual range: of the days in the last {BASELINE_DAYS} that have a value, about 8 in 10 are in it. A day outside it now and then is usual too. It is not medical advice.
        </p>
      )}
      {every !== undefined && (
        <p className="meta">
          There are more than a chart can show. This has the newest of each {every < HOUR ? "hour or less" : `${Math.round(every / HOUR)} hours`}; History on the Health page has them all.
        </p>
      )}
    </>
  );
}

// What the chart is drawn from, newest first.
function Values({ kind, trend, within, unit, now }: { kind: string; trend: Trend; within: string; unit: WeightUnit; now: number }) {
  const [count, setCount] = useState(PAGE);
  const newestFirst = [...trend.points].reverse();
  if (newestFirst.length === 0) return <p className="meta">Nothing in {within}.</p>;
  return (
    <>
      <ul aria-label="Observations" className="list">
        {newestFirst.slice(0, count).map((o) => (
          <li key={o._id}>
            <span className="row-main">{formatWhenInYears(o.at, now)}</span>
            <strong className="number">{valueText({ kind, value: o.value, second: o.second }, unit)}</strong>
          </li>
        ))}
      </ul>
      {newestFirst.length > count && (
        <button type="button" className="btn btn-secondary btn-block" onClick={() => setCount(count + PAGE)}>
          Show older Observations
        </button>
      )}
    </>
  );
}
