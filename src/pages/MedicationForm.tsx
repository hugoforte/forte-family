import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { addedFrom, changedAt, dayInTurn, EVERY_DAY, MAX_EVERY, MAX_TIMES, parseMedication, sameTiming, startedAt, type MedicationFields } from "../../convex/lib/medicationRules";
import type { MedicationAsk } from "../../convex/lib/medications";
import { dayOf } from "../../convex/lib/repeat";
import { LoadedCurrent, SaveProblem, type Notify } from "../design/changedSince";
import { NoConnection, type Person } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { nextDaysText, weekdayName, zoneName, zonesToPick } from "../lib/medications";
import { fromDateInput, toDateInput } from "../lib/time";
import { MedicationText } from "./MedicationText";
import { nameOf, WhoSees } from "./ObservationFields";
import { lastSchedule, useOpenMedication, type Medication, type Pattern, type TypedMedication } from "./openMedication";
import { RemindersArrive } from "./RemindersArrive";

const PROPOSED = "Sent to a Parent as a Proposal.";
const PATTERNS: Record<Pattern, string> = { daily: "Every day", weekly: "Days of the week", other: "Every other day", few: "Every few days" };

// The one form of a Medication: to add it, to change it, and to stop it. What
// is typed lives above the page (openForm.tsx).
export function MedicationForm({ viewer, person, people, onDone }: { viewer: Doc<"members">; person: Person; people: Person[]; onDone: Notify }) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenMedication();
  const form = open!;
  const { opened, start, typed, saving, error } = form;
  const add = useMutation(api.health.addMedication);
  const edit = useMutation(api.health.editMedication);
  const stop = useMutation(api.health.stopMedication);
  const remove = useMutation(api.health.removeMedication);
  const now = useNow();
  const isChild = viewer.role === "child";
  const hints = useId();

  // The Medication as it is now, what the Child asked about it, and the others,
  // for the clocks they go by. Not useQuery, which throws: what is typed stays
  // in sight when any of them fails.
  const medicationId = opened?._id;
  const queries = useMemo((): RequestForQueries => {
    const ofPerson = { memberId: person._id, knowsEvery: true };
    const all = { query: api.health.medications, args: ofPerson };
    if (!medicationId) return { all };
    return { all, live: { query: api.health.medication, args: { medicationId, knowsEvery: true } }, asked: { query: api.health.medicationsAsked, args: ofPerson } };
  }, [medicationId, person._id]);
  const { all, live, asked } = useQueries(queries) as { all?: FunctionReturnType<typeof api.health.medications> | Error; live?: Medication | Error; asked?: MedicationAsk[] | Error };
  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current !== null && opened !== null && current.version !== opened.version;
  const isDeleted = live instanceof ConvexError && !saving;
  const gone = isDeleted || (opened !== null && current?.stoppedAt !== undefined && !saving);
  const theirs = !isChild && Array.isArray(asked) && asked.some((ask) => ask.medicationId === medicationId);
  const zones = zonesToPick([start.timeZone, typed.timeZone, ...(all && !(all instanceof Error) ? all.taken.map((m) => lastSchedule(m).timeZone) : [])], now);

  // Opened a moment ago, or shown again to a Member who had left it.
  const [kept] = useState(unsaved);
  const heading = useRef<HTMLHeadingElement>(null);
  // It opens at its top, wherever the lists were scrolled to. The button that
  // opened it is gone: the heading takes the focus, not the first field, which
  // would bring up a phone's keyboard over the form.
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  const type = (what: Partial<TypedMedication>) => change({ typed: { ...typed, ...what } });

  // Another time, or one less: the focus goes to what is there now.
  const times = useRef<HTMLFieldSetElement>(null);
  const toFocus = useRef<number | null>(null);
  useEffect(() => {
    if (toFocus.current === null) return;
    times.current?.querySelectorAll<HTMLElement>('input[type="time"]')[toFocus.current]?.focus();
    toFocus.current = null;
  }, [typed.times.length]);
  const setTimes = (next: string[], focus: number) => {
    toFocus.current = focus;
    type({ times: next });
  };

  async function run(send: () => Promise<{ status: string }>, done: string) {
    change({ saving: true, error: null });
    try {
      const { status } = await send();
      close();
      onDone(status === "proposed" ? PROPOSED : status === "unchanged" ? "Nothing changed." : done);
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    let fields: MedicationFields;
    try {
      fields = parseMedication(sentFrom(typed));
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    // The version the form opened with, so a change made while it is open is
    // refused rather than overwritten.
    if (opened) void run(() => edit({ medicationId: opened._id, version: opened.version, starts: typed.starts, ...fields }), "Medication saved.");
    else void run(() => add({ memberId: person._id, ...fields }), person.isMe ? "Medication added." : `Medication added for ${nameOf(person, people)}.`);
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  function end(what: "stop" | "delete") {
    const words = {
      stop: isChild ? "Ask a Parent to stop this Medication?" : "Stop this Medication? No Dose of it is due from now on. What was marked stays.",
      delete: isChild ? "Ask a Parent to delete this Medication?" : "Delete this Medication, with every Dose marked for it? To keep them, stop it instead.",
    };
    if (!window.confirm(words[what])) return;
    const asSeen = { medicationId: opened!._id, version: opened!.version };
    if (what === "stop") void run(() => stop(asSeen), "Medication stopped.");
    else void run(() => remove(asSeen), "Medication deleted.");
  }

  const title = `${opened ? "Edit a Medication" : "Add a Medication"}${opened && !person.isMe ? ` for ${nameOf(person, people)}` : ""}`;
  // A new name or another choice of the Reminder alone starts at once.
  const isRescheduled = opened !== null && (lastSchedule(opened).from > now || changesTiming(typed, opened));
  const isEveryFew = typed.pattern === "other" || typed.pattern === "few";
  const nextDays = nextDaysOf(typed, opened, now);
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" noValidate aria-label={title} className="form gap-4">
        <div className="card gap-4">
          {form.loads > 0 && <LoadedCurrent key={form.loads} changed={changed} />}
          {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
          {!opened && people.length > 1 && (
            <label className="field">
              <span>Whose</span>
              <select value={person._id} onChange={(e) => change({ whose: e.target.value })} disabled={saving} className="select">
                {people.map((p) => (
                  <option key={p._id} value={p._id}>
                    {nameOf(p, people)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="field-row">
            <label className="field">
              <span>Name</span>
              <input autoComplete="off" value={typed.name} onChange={(e) => type({ name: e.target.value })} readOnly={saving} className="input" />
            </label>
            <label className="field">
              <span>How much</span>
              <input autoComplete="off" value={typed.amount} onChange={(e) => type({ amount: e.target.value })} readOnly={saving} aria-describedby={`${hints}-amount`} className="input" />
            </label>
          </div>
          <p id={`${hints}-amount`} className="meta">
            Write how much as the label or the doctor says it.
          </p>
          <fieldset disabled={saving}>
            <legend className="legend">When</legend>
            <div className="radios">
              {([false, true] as const).map((asNeeded) => (
                <label key={String(asNeeded)}>
                  <input type="radio" name="when" checked={typed.asNeeded === asNeeded} onChange={() => type({ asNeeded })} />
                  {asNeeded ? "As needed" : "At set times"}
                </label>
              ))}
            </div>
          </fieldset>
          {!typed.asNeeded && (
            <>
              <fieldset ref={times} disabled={saving} className="flex flex-col gap-2">
                <legend className="legend mb-1">Times of the day</legend>
                {typed.times.map((time, i) => (
                  <div key={i} className="dose-time">
                    <input
                      type="time"
                      autoComplete="off"
                      aria-label={`Time ${i + 1}`}
                      value={time}
                      onChange={(e) => type({ times: typed.times.map((t, j) => (j === i ? e.target.value : t)) })}
                      className="input"
                    />
                    {typed.times.length > 1 && (
                      <button type="button" aria-label={`Remove time ${i + 1}`} onClick={() => setTimes(typed.times.filter((_, j) => j !== i), Math.max(0, i - 1))} className="btn btn-quiet btn-neutral btn-remove">
                        ×
                      </button>
                    )}
                  </div>
                ))}
                {typed.times.length < MAX_TIMES && (
                  <button type="button" onClick={() => setTimes([...typed.times, ""], typed.times.length)} className="btn btn-quiet btn-accent btn-inline">
                    Add a time
                  </button>
                )}
              </fieldset>
              <fieldset disabled={saving} aria-describedby={nextDays ? `${hints}-next` : undefined} className="flex min-w-0 flex-col gap-2">
                <legend className="legend">Days</legend>
                <div className="radios">
                  {(Object.keys(PATTERNS) as Pattern[]).map((pattern) => (
                    <label key={pattern}>
                      <input type="radio" name="days" checked={typed.pattern === pattern} onChange={() => type(inTurn(typed, { pattern }, now))} />
                      {PATTERNS[pattern]}
                    </label>
                  ))}
                </div>
                {typed.pattern === "weekly" && (
                  <div role="group" aria-label="Days of the week" className="day-chips">
                    {EVERY_DAY.map((day) => {
                      const isOn = typed.days.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          aria-pressed={isOn}
                          aria-label={weekdayName(day, "long")}
                          onClick={() => type({ days: isOn ? typed.days.filter((d) => d !== day) : [...typed.days, day].sort() })}
                          className={`btn ${isOn ? "btn-primary" : "btn-secondary"}`}
                        >
                          {weekdayName(day)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {isEveryFew && (
                  <div className="field-row">
                    {typed.pattern === "few" && (
                      <label className="field">
                        <span>Every</span>
                        <select value={typed.few} onChange={(e) => type(inTurn(typed, { few: Number(e.target.value) }, now))} className="select">
                          {Array.from({ length: MAX_EVERY - 2 }, (_, i) => i + 3).map((few) => (
                            <option key={few} value={few}>
                              {few} days
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="field">
                      <span>First day</span>
                      <input type="date" autoComplete="off" value={typed.first} onChange={(e) => type({ first: e.target.value })} className="input" />
                    </label>
                  </div>
                )}
                {nextDays && (
                  <p id={`${hints}-next`} role="status" className="next-days">
                    Next Doses{isChild && ", if a Parent says yes today"}: {nextDays}.
                  </p>
                )}
              </fieldset>
              {zones.length > 1 && (
                <label className="field">
                  <span>By the clock of</span>
                  <select value={typed.timeZone} onChange={(e) => type({ timeZone: e.target.value })} disabled={saving} className="select">
                    {zones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zoneName(zone)}
                      </option>
                    ))}
                  </select>
                  <span className="meta subline">The times stay on this clock wherever you are.</span>
                </label>
              )}
              <div className="flex flex-col gap-1">
                <label className="check">
                  <input type="checkbox" checked={typed.remind} onChange={(e) => type({ remind: e.target.checked })} disabled={saving} aria-describedby={`${hints}-remind`} />
                  Send a Reminder at each time
                </label>
                <p id={`${hints}-remind`} className="meta">
                  It says only “You have a Reminder”. It can fail to arrive, so do not rely on it alone.
                </p>
              </div>
              {typed.remind && all && !(all instanceof Error) && <RemindersArrive person={person} people={people} reach={all.reach} />}
            </>
          )}
          {isRescheduled && !gone && (
            <fieldset disabled={saving}>
              <legend className="legend">When the change starts</legend>
              <div className="radios">
                {(["tomorrow", "now"] as const).map((starts) => (
                  <label key={starts}>
                    <input type="radio" name="starts" checked={typed.starts === starts} onChange={() => type({ starts })} />
                    {starts === "now" ? "Now" : "Tomorrow"}
                  </label>
                ))}
              </div>
              <p className="meta">
                {isChild && (typed.starts === "tomorrow" ? "It starts the day after a Parent says yes. " : "It starts when a Parent says yes. ")}
                {typed.starts === "tomorrow"
                  ? isChild
                    ? "Doses before that stay as they are."
                    : "Today's Doses stay as they are."
                  : "What is still to come today follows the change. Look at today's Doses after it: one that was already taken may be there again, at its new time."}
              </p>
            </fieldset>
          )}
          {theirs && !gone && (
            <p className="form-msg status-msg lost-msg">{nameOf(person, people)} asked for a change to this Medication, which waits in Proposals. Saving yours ends it.</p>
          )}
          {gone ? (
            <div className="card warn">
              <p role="alert" className="meta">
                <strong className="row-title">{isDeleted ? "This Medication is gone." : "This Medication was stopped."}</strong> It was {isDeleted ? "deleted" : "stopped"} while you were editing it. What you wrote is still here: add it as a new
                Medication, or cancel.
              </p>
              <button type="button" onClick={makeNew} className="btn btn-secondary btn-block">
                Make it a new Medication
              </button>
            </div>
          ) : (
            <SaveProblem what="Medication" changed={changed} pending={saving} error={error} onLoad={() => current && load(current)}>
              {current && <MedicationText medication={{ name: current.name, ...lastSchedule(current), remind: current.remind }} now={now} span={lastSchedule(current)} isChoice />}
            </SaveProblem>
          )}
          <NoConnection saving={saving} />
          <div className="btn-row">
            {!gone && (
              <button type="submit" aria-disabled={saving} className="btn btn-primary btn-lg">
                {saving ? "Saving…" : isChild ? "Send to a Parent" : opened ? "Save" : "Add"}
              </button>
            )}
            <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
              Cancel
            </button>
          </div>
          {opened && !gone && (
            <div className="flex flex-wrap gap-x-6">
              <button type="button" disabled={saving} onClick={() => end("stop")} className="btn btn-quiet btn-inline">
                {isChild ? "Ask a Parent to stop it" : "Stop this Medication"}
              </button>
              <button type="button" disabled={saving} onClick={() => end("delete")} className="btn btn-danger btn-inline">
                {isChild ? "Ask a Parent to delete it" : "Delete"}
              </button>
            </div>
          )}
          {isChild && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
        </div>
        <WhoSees viewer={viewer} person={person} people={people} />
      </form>
    </>
  );
}

// The times as minutes past midnight. A browser gives nothing for a time that
// is typed in part: one left out without a word would be a Dose less.
function timesOf({ asNeeded, times }: TypedMedication): number[] {
  if (asNeeded) return [];
  if (times.includes("")) throw new ConvexError(times.length === 1 ? "Say at what time it is taken, or pick As needed" : "Fill in every time, or remove it");
  const minutes = times.map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)));
  if (new Set(minutes).size < minutes.length) throw new ConvexError("Two of the times are the same");
  return minutes;
}

// The days as they are sent. An app from before "every few days" does not say
// `every`, so this one always does.
function daysOf({ pattern, days, few, first }: TypedMedication): Pick<MedicationFields, "days" | "every"> {
  if (pattern === "daily") return { days: EVERY_DAY, every: null };
  if (pattern === "weekly") return { days, every: null };
  const day = fromDateInput(first);
  if (day === undefined) throw new ConvexError("Say the first day");
  return { days: [], every: { days: pattern === "other" ? 2 : few, first: day } };
}
const sentFrom = (typed: TypedMedication) => ({ ...typed, times: timesOf(typed), ...(typed.asNeeded ? { days: [], every: null } : daysOf(typed)) });

// Another number of days counts on from the next day there is, not from a
// first day long ago, which would move it.
function inTurn(typed: TypedMedication, what: Partial<TypedMedication>, now: number): Partial<TypedMedication> {
  const next = { ...typed, ...what };
  const { every } = attempt(() => daysOf(typed)) ?? {};
  const { every: then } = attempt(() => daysOf(next)) ?? {};
  if (!every || !then || every.days === then.days) return what;
  return { ...what, first: toDateInput(dayInTurn(every, dayOf(now, typed.timeZone))) };
}

// The next days that come of what is typed, where it is or was every few days:
// so a wrong first day is seen before the save. A Child reads them as of now.
function nextDaysOf(typed: TypedMedication, opened: Medication | null, now: number): string | undefined {
  if (typed.asNeeded || !(typed.pattern === "other" || typed.pattern === "few" || (opened && lastSchedule(opened).every))) return undefined;
  return attempt(() => {
    // The days are known before the times are: the last minute stands in.
    const times = attempt(() => timesOf(typed)) ?? [24 * 60 - 1];
    const sent = parseMedication({ ...typed, name: "a name", times, ...daysOf(typed) });
    const from = opened ? now : addedFrom(now);
    return nextDaysText(opened ? changedAt(opened.schedules, sent, typed.starts, now) : startedAt([], sent, from), typed.timeZone, now, from);
  });
}

// What is typed in part gives nothing yet.
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (err) {
    if (err instanceof ConvexError) return undefined;
    throw err;
  }
}

// Whether what is typed says something else of when it is taken, or how much.
function changesTiming(typed: TypedMedication, opened: Medication): boolean {
  try {
    return !sameTiming(parseMedication({ ...sentFrom(typed), name: "a name" }), lastSchedule(opened));
  } catch {
    // Not filled in yet, so it is another one.
    return true;
  }
}
