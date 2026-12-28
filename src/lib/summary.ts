// What a doctor's summary says: what a Member typed in, chosen by them for one
// print, and what is left out of it. It judges nothing, and says so where the
// app counted. Nothing of it is stored (ADR-0012).
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { documentKindName } from "../../convex/lib/documentRules";
import type { Schedule } from "../../convex/lib/medicationRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { visitTitle } from "../../convex/lib/visitRules";
import { kindName, valueText } from "./health";
import { correctionsOf, lastWord, schedulesAt, statusWord, timingText, whenOf, whoText, type Mark, type PastDose, type PastDoses } from "./medications";
import { resultText } from "./reportValues";
import { formatDate, formatWhenInYears, startOfDay } from "./time";

type Medications = FunctionReturnType<typeof api.health.medications>;
type Medication = Medications["taken"][number];
export type Facts = {
  // Everyone in the Family, also those whose Health the viewer may not open.
  members: FunctionReturnType<typeof api.members.list>;
  medications: Medications;
  // Of the days from dosesFrom on, today left out.
  past: PastDoses;
  reports: FunctionReturnType<typeof api.health.documents>;
  values: FunctionReturnType<typeof api.health.memberValues>;
  latest: FunctionReturnType<typeof api.health.latest>;
  // Of each kind in `latest`, those from measuredFrom its latest on.
  before: { kind: string; points: FunctionReturnType<typeof api.health.trend>["points"] }[];
  // The newest ones, and some that are still ahead.
  visits: FunctionReturnType<typeof api.health.visits>;
};
export type About = { now: number; unit: WeightUnit; viewerName: string; isChild: boolean };

// Whole days that are over: a Dose of today may just not be marked yet.
export const DOSE_DAYS = 14;
export const dosesFrom = (now: number): number => startOfDay(now, DOSE_DAYS);
const STOPPED_MONTHS = 3;
// How long before the latest measurement the earlier ones are, and from when on
// the page reads them: the start of a month, so that one more measurement does
// not make it read them all again.
const EARLIER_MONTHS = [1, 3, 6, 12];
export const measuredFrom = (latestAt: number): number => new Date(new Date(latestAt).getFullYear(), new Date(latestAt).getMonth() - 15, 1).getTime();
export const VISITS_READ = 20;
// How many of the newest are in unless the Member says otherwise: of the
// reports the newest, and one more of the last year.
const REPORTS_IN = 2;
const VISITS_IN = 3;
// How many of them there are to choose from.
const REPORTS_SHOWN = 10;
const VISITS_SHOWN = 6;

// The same day so many months before, or the last one of a shorter month.
function monthsBefore(at: number, months: number): number {
  const d = new Date(at);
  const last = new Date(d.getFullYear(), d.getMonth() - months + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() - months, Math.min(d.getDate(), last), d.getHours(), d.getMinutes(), d.getSeconds()).getTime();
}

// ---------- What goes in ----------

export type PartKey = "now" | "doses" | "stopped" | "reports" | "measurements" | "visits" | "notes";
export type Item = { key: string; name: string; isIn: boolean };
export type Part = { key: PartKey; name: string; hint?: string; isIn: boolean; items: Item[] };
// What the Member ticked or unticked, by the key of a part or of an item.
export type Picked = ReadonlyMap<string, boolean>;

const pastVisits = ({ visits }: Facts, now: number) => visits.page.filter(({ at }) => at <= now);
const stoppedLately = ({ medications }: Facts, now: number) => medications.stopped.filter(({ stoppedAt }) => stoppedAt !== undefined && stoppedAt >= startOfDay(monthsBefore(now, STOPPED_MONTHS), 0));
const keptReports = ({ reports }: Facts) => reports.documents.filter(({ isWaiting }) => !isWaiting);
const reportsWithValues = (facts: Facts) => keptReports(facts).filter(({ _id }) => facts.values.values.some(({ documentId }) => documentId === _id));

export function partsOf(facts: Facts, { now }: Pick<About, "now">, picked: Picked): Part[] {
  const isIn = (key: string, unlessPicked = true) => picked.get(key) ?? unlessPicked;
  const medicine = ({ _id, name }: Medication): Item => ({ key: `medication:${_id}`, name, isIn: isIn(`medication:${_id}`) });
  const part = (key: PartKey, name: string, items: Item[], hint?: string): Part => ({ key, name, hint, isIn: isIn(key, key !== "notes"), items });
  return [
    part("now", "Medications taken now", facts.medications.taken.map(medicine)),
    part("stopped", `Medications stopped in the last ${STOPPED_MONTHS} months`, stoppedLately(facts, now).map(medicine)),
    part("doses", `Doses of the last ${DOSE_DAYS} days`, [], "How many were marked as taken, as missed or not at all."),
    part(
      "reports",
      "Values of reports",
      reportsWithValues(facts)
        .slice(0, REPORTS_SHOWN)
        .map(({ _id, title, at }, i) => ({ key: `report:${_id}`, name: `${title}, ${formatDate(at, now)}`, isIn: isIn(`report:${_id}`, i === 0 || (i < REPORTS_IN && at >= monthsBefore(now, 12))) })),
    ),
    part("measurements", "Measurements", facts.latest.map(({ kind }) => ({ key: `kind:${kind}`, name: kindName(kind), isIn: isIn(`kind:${kind}`) }))),
    part(
      "visits",
      "Last Visits",
      pastVisits(facts, now)
        .slice(0, VISITS_SHOWN)
        .map((visit, i) => ({ key: `visit:${visit._id}`, name: `${visitTitle(visit)}, ${formatDate(visit.at, now)}`, isIn: isIn(`visit:${visit._id}`, i < VISITS_IN) })),
    ),
    part("notes", "Notes of these Visits", [], "What came of each Visit, in the words you typed. They stay out unless you tick this."),
  ];
}

// Whether nothing is on the paper but the Medications that are taken now. Such
// a list is never too long to print: a doctor needs all of it.
export function mayBeLong(parts: Part[], questions: string): boolean {
  const isIn = (key: PartKey) => parts.some((part) => part.key === key && part.isIn);
  return isIn("now") && !(["stopped", "reports", "measurements", "visits"] as const).some(isIn) && linesOf(questions).length === 0;
}

// ---------- The paper ----------

// The first words of a cell may stand out. Its text can have lines of its own.
export type Cell = { strong?: string; text: string };
// A part of the paper: a table where it has columns, or else lines. `loud`
// stands out, before anything else of it.
export type Section = { key: string; title: string; loud?: string; intro?: string; columns?: string[]; rows: Cell[][] };

const line = (text: string, strong?: string): Cell[] => [{ strong, text }];
const count = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

// How the Doses of one Medication were marked. A Dose that nobody marked is
// that and no more: it is never called missed.
export function dosesText(past: PastDoses, medicationId: string, now: number): string {
  const of = <T extends { medicationId: string }>(doses: T[]) => doses.filter((d) => d.medicationId === medicationId);
  const wordOf = (dose: Mark | undefined) => (dose && dose.status !== "takenBack" ? lastWord(dose).status : undefined);
  const due = of(past.scheduled).map(({ dose }) => wordOf(dose));
  const taken = of(past.asNeeded).filter(({ dose }) => wordOf(dose) === "taken");
  const how = (status: string | undefined) => due.filter((word) => word === status).length;
  const parts = [
    how("taken") > 0 && `${how("taken")} marked as taken`,
    how("missed") > 0 && `${how("missed")} marked as missed`,
    how(undefined) > 0 && `${how(undefined)} not marked`,
  ].filter((text) => text !== false);
  const texts = [
    due.length > 0 && `${due.length} due: ${parts.join(", ")}`,
    taken.length > 0 && `${due.length > 0 ? "As needed: marked" : "Marked"} as taken ${taken.length === 1 ? "once" : `${taken.length} times`}, last on ${formatWhenInYears(Math.max(...taken.map(({ dose }) => dose.at)), now)}`,
  ].filter((text) => text !== false);
  return texts.join(". ") || "None marked, and none due";
}

// "20 mg" stays on one line: a number that stands alone at the end of one could
// be read with another unit. One of many words has to break somewhere.
const amountText = (amount: string): string => (amount.length <= 14 ? amount.replace(/ /g, "\u00a0") : amount);
const afterName = (amount: string | undefined): string => (amount === undefined ? "" : ` ${amountText(amount)}`);

// How much of it is taken and when, as part of a sentence.
const amountAndTiming = (schedule: Schedule, now: number): string =>
  `${schedule.amount === undefined ? "" : `${amountText(schedule.amount)}, `}${timingText(schedule, now, schedule).replace(/^(Every|As)/, (word) => word.toLowerCase())}`;

// All that it was before within the counted days, the latest first: some of the
// Doses beside it were that.
function beforeThat({ schedules }: Medication, now: number): string[] {
  const before = schedules.filter(({ from }) => from <= now).slice(0, -1);
  return before.reverse().flatMap((schedule) => {
    if (schedule.until === undefined || schedule.until <= dosesFrom(now)) return [];
    // One that ended at a midnight was last taken on the day before.
    const until = formatDate(schedule.until - 1, now);
    const when = schedule.from > dosesFrom(now) ? `From ${formatDate(schedule.from, now)} until ${until}` : `Until ${until}`;
    return [`${when}: ${amountAndTiming(schedule, now)}`];
  });
}

const byWhom = (word: Pick<Mark, "by">, viewerName: string) => (word.by.isMe ? viewerName : whoText(word));
function correctedLine(d: PastDose, { now, viewerName }: About): Cell[] {
  const dose = d.dose!;
  const at = (time: number) => `on ${formatWhenInYears(time, now)}`;
  const later = correctionsOf(dose).map((c) => `Corrected to ${statusWord(c.status)} ${at(c.at)} by ${byWhom(c, viewerName)}.`);
  return line(`, ${formatWhenInYears(whenOf(d), now)}: first marked as ${statusWord(dose.status)} ${"dueAt" in d ? `${at(dose.at)} ` : ""}by ${byWhom(dose, viewerName)}. ${later.join(" ")}`, d.name);
}

// The latest one, and for each of some months before it the last one from
// then: chosen by their dates alone, so never for being high or low.
export function earlierOf<T extends { _id: string; at: number }>(latest: Pick<T, "_id" | "at">, points: T[]): T[] {
  const found = EARLIER_MONTHS.flatMap((months) => points.filter(({ _id, at }) => _id !== latest._id && at <= monthsBefore(latest.at, months)).slice(-1));
  return found.filter((point, i) => found.findIndex(({ _id }) => _id === point._id) === i);
}

// All of the paper but its head, in the order a doctor reads it.
export function paperOf(facts: Facts, about: About, parts: Part[], questions: string): Section[] {
  const { now, unit } = about;
  const part = (key: PartKey) => parts.find((p) => p.key === key)!;
  const isIn = (key: PartKey, item: string) => part(key).isIn && part(key).items.some((i) => i.key === item && i.isIn);
  const date = (at: number) => formatDate(at, now);
  const withDoses = part("doses").isIn;
  const sections: Section[] = [];

  const taken = facts.medications.taken.filter(({ _id }) => isIn("now", `medication:${_id}`));
  const stopped = stoppedLately(facts, now).filter(({ _id }) => isIn("stopped", `medication:${_id}`));
  const doses = (medicationId: string) => (withDoses ? [{ text: dosesText(facts.past, medicationId, now) }] : []);
  const dosesTitle = withDoses ? [`Doses, ${date(dosesFrom(now))} to ${date(startOfDay(now, 1))}`] : [];
  const how = "The app counted the Doses as they were marked. “Not marked” means that nobody marked it, not that it was missed.";
  // Always there, and it says beside the list when that is not whole: a doctor
  // may read no further before they prescribe.
  const all = facts.medications.taken.length;
  const missing = all - taken.length;
  sections.push({
    key: "now",
    title: "Medications taken now",
    ...(missing > 0 && {
      loud: taken.length > 0 ? `Not the whole list: the family left out ${missing} more ${missing === 1 ? "Medication" : "Medications"}. Ask which.` : `The family left out ${all === 1 ? "the one Medication there is" : `all ${all} Medications`}. Ask which.`,
    }),
    ...(taken.length > 0 && { intro: withDoses ? how : undefined, columns: ["Medication", "When", ...dosesTitle] }),
    rows: taken.map((medication) => {
      const { current, next } = schedulesAt(medication, now);
      const shown = current ?? next!;
      const when = [
        current && timingText(current, now, current),
        current && `In the app like this since ${date(current.from)}`,
        ...beforeThat(medication, now),
        next && `From ${date(next.from)}: ${amountAndTiming(next, now)}`,
      ];
      return [{ strong: medication.name, text: afterName(shown.amount) }, { text: when.filter(Boolean).join("\n") }, ...doses(medication._id)];
    }),
  });
  if (all === 0) sections.at(-1)!.rows.push(line("The family typed in none. Ask whether any is taken."));
  if (part("stopped").isIn && stopped.length > 0) {
    sections.push({
      key: "stopped",
      title: `Stopped in the last ${STOPPED_MONTHS} months`,
      columns: ["Medication", "Stopped", ...dosesTitle],
      rows: stopped.map((medication) => {
        const { amount } = medication.schedules[medication.schedules.length - 1];
        return [{ strong: medication.name, text: afterName(amount) }, { text: [date(medication.stoppedAt!), ...beforeThat(medication, now)].join("\n") }, ...doses(medication._id)];
      }),
    });
  }
  const shownIds = [...taken, ...stopped].map(({ _id }): string => _id);
  const corrected = [...facts.past.scheduled, ...facts.past.asNeeded].filter((d) => shownIds.includes(d.medicationId) && d.dose && correctionsOf(d.dose).length > 0).sort((a, b) => whenOf(a) - whenOf(b));
  if (withDoses && corrected.length > 0) sections.push({ key: "corrected", title: "Marks that a Parent corrected later", intro: "Counted above as they were corrected.", rows: corrected.map((d) => correctedLine(d, about)) });

  const reports = reportsWithValues(facts);
  for (const { _id, kind, title, from, at } of reports.filter(({ _id }) => isIn("reports", `report:${_id}`))) {
    sections.push({
      key: `report:${_id}`,
      title: `${title}, ${date(at)}`,
      intro: `${documentKindName(kind)}${from === undefined ? "" : `, ${from}`}. Copied by hand from the report.`,
      columns: ["Test", "Result", "The lab's own range"],
      rows: facts.values.values.filter(({ documentId }) => documentId === _id).map((value) => [{ strong: value.name, text: "" }, { text: resultText(value) }, { text: value.range ?? "none typed in" }]),
    });
  }
  if (part("reports").isIn && reports.length === 0) sections.push({ key: "reports", title: "Values of reports", rows: [line("The family typed in none.")] });

  const measured = facts.latest.filter(({ kind }) => isIn("measurements", `kind:${kind}`));
  if (part("measurements").isIn && (measured.length > 0 || facts.latest.length === 0)) {
    sections.push({
      key: "measurements",
      title: "Measurements",
      ...(measured.length > 0 && { intro: "Earlier: the last ones from about 1, 3, 6 and 12 months before the latest.", columns: ["What", "Latest", "Earlier"] }),
      rows:
        measured.length === 0
          ? [line("The family typed in none.")]
          : measured.map((o) => [
              { strong: kindName(o.kind), text: "" },
              { text: `${valueText(o, unit)} on ${date(o.at)}` },
              {
                text:
                  earlierOf(o, facts.before.find(({ kind }) => kind === o.kind)?.points ?? [])
                    .map((point) => `${valueText({ kind: o.kind, ...point }, unit)} on ${date(point.at)}`)
                    .join("; ") || "none from then",
              },
            ]),
    });
  }

  const past = pastVisits(facts, now);
  const visits = past.filter(({ _id }) => isIn("visits", `visit:${_id}`));
  const notes = part("notes").isIn;
  if (part("visits").isIn && (visits.length > 0 || past.length === 0)) {
    sections.push({
      key: "visits",
      title: "Last Visits",
      rows: visits.length === 0 ? [line("The family typed in none.")] : visits.flatMap((visit) => [line(`, ${date(visit.at)}`, visitTitle(visit)), ...(notes ? linesOf(visit.note ?? "No note.").map((text) => line(text)) : [])]),
    });
  }
  const asked = linesOf(questions);
  if (asked.length > 0) sections.push({ key: "questions", title: "Questions for the doctor", rows: asked.map((text) => line(text)) });
  sections.push({ key: "leftOut", title: "Not in this summary", rows: leftOut(facts, about, parts).map((text) => line(text)) });
  return sections;
}

const linesOf = (text: string): string[] => text.split("\n").map((l) => l.trim()).filter((l) => l !== "");

// What the doctor would else take for "there is none".
function leftOut(facts: Facts, { now, isChild }: About, parts: Part[]): string[] {
  const part = (key: PartKey) => parts.find((p) => p.key === key)!;
  const out = (key: PartKey) => (part(key).isIn ? part(key).items.filter(({ isIn }) => !isIn).length : part(key).items.length);
  const taken = out("now");
  const stopped = out("stopped");
  const older = facts.medications.stopped.length - stoppedLately(facts, now).length;
  const withValues = reportsWithValues(facts);
  const reports = withValues.length - part("reports").items.filter(({ isIn }) => part("reports").isIn && isIn).length;
  const files = keptReports(facts).length - withValues.length;
  const kinds = out("measurements");
  const past = pastVisits(facts, now);
  const visits = past.filter(({ _id }) => part("visits").isIn && part("visits").items.some(({ key, isIn }) => isIn && key === `visit:${_id}`));
  const hasMedications = (["now", "stopped"] as const).some((key) => part(key).isIn && part(key).items.some(({ isIn }) => isIn));
  return [
    "Allergies, illnesses and vaccinations: the app does not keep them.",
    taken > 0 && `${count(taken, "Medication")} that ${taken === 1 ? "is" : "are"} taken now.`,
    stopped > 0 && `${count(stopped, "Medication")} stopped in the last ${STOPPED_MONTHS} months.`,
    older > 0 && `${facts.medications.moreStopped ? "More than " : ""}${count(older, "Medication")} stopped before that.`,
    !part("doses").isIn && hasMedications && "How the Doses were marked.",
    // Which of the old ones have values is not known then.
    facts.values.more && reports + files > 0 && `${count(reports + files, "other report")}, with values or kept as files only.`,
    !facts.values.more && reports > 0 && `The values of ${count(reports, "other report")}.`,
    !facts.values.more && files > 0 && `${count(files, "report")} kept as ${files === 1 ? "a file" : "files"} only. Ask the family to show ${files === 1 ? "it" : "them"}.`,
    kinds > 0 && `${count(kinds, "kind")} of measurement.`,
    (visits.length < past.length || !facts.visits.isDone) && `${visits.length > 0 ? "Other" : "The"} Visits to doctors and dentists.`,
    !part("notes").isIn && visits.some(({ note }) => note !== undefined) && "What came of the Visits: there are notes.",
    isChild && "Changes that wait for a Parent's answer, if there are any.",
  ].filter((text) => text !== false);
}

// ---------- The pages ----------

// How high a section is before its first row, and each of its rows.
export type Measured = { head: number; rows: number[] };
// A part of a section on one page: its rows from one on and before another.
export type Piece = { section: number; from: number; until: number };

// Fills one page after the other, each `room` high. A row is never cut, and a
// title never stands alone at the end of a page.
export function pagesOf(sections: Measured[], room: number): Piece[][] {
  const pages: Piece[][] = [[]];
  let left = room;
  sections.forEach(({ head, rows }, section) => {
    let from = 0;
    do {
      if (head + (rows[from] ?? 0) > left && pages[pages.length - 1].length > 0) {
        pages.push([]);
        left = room;
      }
      left -= head;
      let until = from;
      // One that is higher than a page goes on one of its own.
      while (until < rows.length && (rows[until] <= left || until === from)) left -= rows[until++];
      pages[pages.length - 1].push({ section, from, until });
      from = until;
    } while (from < rows.length);
  });
  return pages;
}
