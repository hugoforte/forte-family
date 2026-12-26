import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_VALUES, parseLine, type ValueLine } from "../../convex/lib/reportValueRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { asLine, countText, doubtsOf, TEST_NAMES, unitFor, unitNote, unitsOf, valueLine, type EarlierValue, type LineField } from "../lib/reportValues";
import { formatDate } from "../lib/time";
import { isDraftDone, NEW_LINE, typedFrom, useOpenDocument, type HealthDocument, type TypedLine, type TypedValues } from "./openDocument";
import { ReportValueText } from "./ReportValueText";

const FIELDS: LineField[] = ["name", "result", "unit", "range"];
type Problem = { field: LineField; message: string };

// What stands in the way of a line, and in which of its fields: each one is
// read beside others that can be read.
function problemOf(typed: Record<LineField, string>): Problem | null {
  const fine: ValueLine = { name: "x", result: "1" };
  const line = asLine(typed);
  for (const field of FIELDS) {
    try {
      parseLine({ ...fine, [field]: line[field] });
    } catch (err) {
      if (!(err instanceof ConvexError)) throw err;
      return { field, message: userMessage(err) };
    }
  }
  return null;
}

const readLine = (typed: Record<LineField, string>): ValueLine => {
  const { name, result, unit, range } = parseLine(asLine(typed));
  return { name, result, unit, range };
};
const typedLine = ({ name, result, unit = "", range = "" }: ValueLine): Record<LineField, string> => ({ name, result, unit, range });

type Props = {
  viewer: Doc<"members">;
  // Whose they are, when it is not the viewer.
  child: string;
  current: HealthDocument;
  // The values as they are now, once they are known.
  live: FunctionReturnType<typeof api.health.values> | undefined;
  onSaved: (message: string) => void;
  onLeave: () => void;
};

// The values of one report, typed in beside its file: one line at a time, whose
// fields stay where they are under the hands, and the list that they go to.
// Only what the app can read gets into the list, as it was read. All of the
// list is saved at once (saveValues), or none of it.
export function ValuesForm({ viewer, child, current, live, onSaved, onLeave }: Props) {
  const { form, unsaved, change, load, close } = useOpenDocument();
  const { typed, saving, error, loads } = form!;
  const values = typed.values!;
  const { draft, lines, seen } = values;
  const save = useMutation(api.health.saveValues);
  const now = useNow();
  const isChild = viewer.role === "child";
  const [kept] = useState(unsaved);
  const id = useId();

  // Also between two renders: Enter moves on before the page has drawn itself.
  const latest = useRef(values);
  latest.current = values;
  const set = (next: TypedValues) => {
    latest.current = next;
    change({ typed: { ...typed, values: next }, error: null });
  };

  // Not useQuery, which throws: without them the page only knows less.
  const queries = useMemo((): RequestForQueries => ({ all: { query: api.health.memberValues, args: { memberId: form!.whose } } }), [form!.whose]);
  const all = useQueries(queries).all as FunctionReturnType<typeof api.health.memberValues> | undefined | Error;
  const earlier = useMemo((): EarlierValue[] => (!all || all instanceof Error ? [] : all.values.filter(({ documentId }) => documentId !== current._id)), [all, current._id]);
  const names = useMemo(() => [...new Set([...earlier.map(({ name }) => name), ...TEST_NAMES])], [earlier]);
  const units = [...new Set([...unitsOf(draft.name), ...earlier.flatMap(({ unit }) => unit ?? []), ...lines.flatMap(({ unit }) => unit || [])])];

  const [problem, setProblem] = useState<Problem | null>(null);
  // The Member wanted this line in the list, and is asked to look at it again.
  const [isAsked, setAsked] = useState(false);
  const [said, setSaid] = useState("");
  const [removed, setRemoved] = useState<{ line: TypedLine; at: number } | null>(null);
  const [isWord, setWord] = useState(false);

  const inputs = useRef<Partial<Record<LineField, HTMLInputElement | null>>>({});
  const saver = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const putBack = useRef<HTMLButtonElement>(null);
  const focus = (field: LineField) => inputs.current[field]?.focus();
  const stop = (found: Problem) => {
    setProblem(found);
    focus(found.field);
  };
  // The button that opened it is gone.
  useEffect(() => {
    if (!kept) focus("name");
  }, []);
  // A page that the Member left while it saved shows them the list later.
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const othersOf = ({ draft, lines }: TypedValues) => lines.filter(({ key }) => key !== draft.key).map(asLine);
  const doubtsIn = (typedNow: TypedValues): string[] => (problemOf(typedNow.draft) ? [] : doubtsOf(readLine(typedNow.draft), { others: othersOf(typedNow), earlier, now }));
  const doubts = isAsked ? doubtsIn(values) : [];
  // Under a phone's keyboard, or below the end of its screen, nobody reads it.
  const again = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isAsked) again.current?.scrollIntoView?.({ block: "nearest" });
  }, [isAsked]);

  function type(field: LineField, value: string) {
    const { draft } = latest.current;
    set({ ...latest.current, draft: { ...draft, [field]: value, unitFrom: field === "unit" ? null : draft.unitFrom } });
    setProblem(null);
    // What was asked is about the line as it was. Asked anew at each key, a
    // screen reader would never be quiet.
    setAsked(false);
  }

  // Once the name is typed: the unit of that test in this Member's last report.
  // One that the Member typed stays.
  function fillUnit() {
    const { draft, lines } = latest.current;
    if (draft.key !== null || (draft.unit !== "" && draft.unitFrom === null)) return;
    const last = lines.at(-1);
    const found = unitFor(draft.name, earlier, last && asLine(last));
    const unitFrom = found && (found.from === "before" ? "The unit is that of the value before. Does the report say the same?" : `The unit is that of ${formatDate(found.from.at, now)}. Does this report say the same?`);
    if (draft.unit === (found?.unit ?? "") && draft.unitFrom === unitFrom) return;
    set({ ...latest.current, draft: { ...draft, unit: found?.unit ?? "", unitFrom } });
    isUnseen.current = found !== null;
  }
  // The click that leaves the name can be the one on "Add to the list". Until
  // the cursor is in a field again, nobody had the time to read the unit.
  const isUnseen = useRef(false);

  // Puts the line into the list, as it was read. Null when it stays where it
  // is: the page says why, and the focus is where it can be put right.
  function add({ isSure = false } = {}): TypedValues | null {
    const typedNow = latest.current;
    const { draft, lines } = typedNow;
    const found = problemOf(draft);
    if (found) {
      stop(found);
      return null;
    }
    if (draft.key === null && lines.length >= MAX_VALUES) {
      stop({ field: "name", message: `A report has at most ${MAX_VALUES} values` });
      return null;
    }
    if (isUnseen.current) {
      stop({ field: "unit", message: `The unit was filled in just now: ${draft.unit}. Look at it, then go on.` });
      return null;
    }
    if (!isSure && doubtsIn(typedNow).length > 0) {
      setAsked(true);
      // Not the button that says yes: a hand that types on would press it.
      focus("result");
      return null;
    }
    const line = readLine(draft);
    const next: TypedValues = {
      ...typedNow,
      lines:
        draft.key === null
          ? [...lines, { key: Math.max(-1, ...lines.map(({ key }) => key)) + 1, ...typedLine(line) }]
          : lines.map((one) => (one.key === draft.key ? { ...one, ...typedLine(line) } : one)),
      draft: NEW_LINE,
    };
    set(next);
    settle(`${draft.key === null ? "Added" : "Changed"}: ${valueLine(line)}.`);
    return next;
  }

  function settle(message: string) {
    setProblem(null);
    setAsked(false);
    setWord(false);
    setRemoved(null);
    setSaid(message);
  }

  // Where the hands go after a line: to the next one, or back to the row that
  // was changed.
  const after = useRef<{ row: number } | null>(null);
  useEffect(() => {
    if (after.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-row="${after.current.row}"] button`)?.focus();
    after.current = null;
  });
  function goOn(key: number | null) {
    if (key === null) focus("name");
    else after.current = { row: key };
  }

  function submitLine(e?: FormEvent, isSure = false) {
    e?.preventDefault();
    if (saving) return;
    const { draft } = latest.current;
    if (draft.key !== null && isDraftDone(latest.current)) return leaveLine();
    if (add({ isSure })) goOn(draft.key);
  }

  // Lets go of what is typed in the line, and of nothing in the list.
  function leaveLine() {
    const { key } = latest.current.draft;
    set({ ...latest.current, draft: NEW_LINE });
    settle("");
    goOn(key);
  }

  function onKey(e: KeyboardEvent, field: LineField) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (saving) return;
    if (field === "name") fillUnit();
    const { draft, lines } = latest.current;
    if (draft.key === null && isDraftDone(latest.current) && lines.length > 0) return saver.current?.focus();
    // A result that cannot be read is said at once, while the eyes are on it.
    const found = field === "range" ? null : problemOf(draft);
    if (found?.field === field) return stop(found);
    // Past no field, also a filled one: hands that type the unit of each line
    // would put it into the range. What is there is selected, so they replace it.
    const next = FIELDS[FIELDS.indexOf(field) + 1];
    if (!next) return submitLine();
    focus(next);
    inputs.current[next]?.select();
  }

  function changeLine(line: TypedLine) {
    if (!isDraftDone(latest.current) && !add()) return;
    set({ ...latest.current, draft: { ...line, unitFrom: null } });
    settle("");
    focus("result");
  }
  function removeLine(line: TypedLine) {
    const { lines } = latest.current;
    set({ ...latest.current, lines: lines.filter((one) => one !== line) });
    settle(`Removed: ${valueLine(asLine(line))}.`);
    setRemoved({ line, at: lines.indexOf(line) });
  }
  // The button that removed it is gone, and to press Enter twice harms nothing.
  useEffect(() => {
    if (removed) putBack.current?.focus();
  }, [removed]);

  async function saveAll() {
    if (saving) return;
    const ready = isDraftDone(latest.current) ? latest.current : add();
    if (!ready) return;
    if (ready.lines.length === 0 && seen.length === 0) return stop({ field: "name", message: "Type a value first" });
    const all = seen.length === 1 ? "the only value" : `all ${seen.length} values`;
    if (ready.lines.length === 0 && !window.confirm(isChild ? `Ask a Parent to delete ${all} of this report?` : `Delete ${all} of this report?`)) return;
    change({ saving: true, error: null });
    try {
      const { status } = await save({ documentId: current._id, seen, lines: ready.lines.map(({ key: _, id, ...line }) => ({ ...(id === undefined ? {} : { id }), ...asLine(line) })) });
      if (!isShown.current) return close();
      // The report stays open, with its values as they are now.
      load(current);
      onSaved(status === "proposed" ? "Sent to a Parent as a Proposal." : status === "unchanged" ? "Nothing changed." : ready.lines.length === 0 ? "The values are deleted." : `${countText(ready.lines.length)} saved.`);
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  const changed = live !== undefined && (live.values.length !== seen.length || live.values.some(({ id, version }) => !seen.some((value) => value.id === id && value.version === version)));
  const isNew = draft.key === null;
  const isDone = isDraftDone(values);
  const count = lines.length + (isNew && !isDone ? 1 : 0);
  const reads = problemOf(draft) === null ? readLine(draft) : null;
  const note = reads && unitNote(reads, earlier);
  const input = (field: LineField, label: string, more: { list?: string; inputMode?: "decimal" | "text" } = {}) => (
    <label data-field={field} className="field">
      <span>{label}</span>
      <input
        ref={(element) => {
          inputs.current[field] = element;
        }}
        autoComplete="off"
        autoCapitalize={field === "name" ? "sentences" : "none"}
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        value={draft[field]}
        onChange={(e) => type(field, e.target.value)}
        onFocus={() => {
          isUnseen.current = false;
        }}
        onBlur={field === "name" ? fillUnit : undefined}
        onKeyDown={(e) => onKey(e, field)}
        readOnly={saving}
        aria-invalid={problem?.field === field || undefined}
        aria-describedby={problem?.field === field ? `${id}-problem` : field === "result" ? `${id}-reads` : undefined}
        className="input"
        {...more}
      />
    </label>
  );

  return (
    <div role="group" aria-label="The values of this report" className="card gap-4">
      {loads > 0 && <LoadedCurrent key={loads} changed={changed} />}
      {kept && <p role="status" className="form-msg status-msg lost-msg">You did not save this yet.</p>}
      <p className="meta">They get the date of the report, {formatDate(current.at, now)}. You can leave out what you do not need: it stays in the file.</p>
      <form onSubmit={submitLine} autoComplete="off" aria-label={isNew ? "The next value" : "Change a value"} className="card secondary">
        <p className="legend">{isNew ? (lines.length === 0 ? "The first value" : "The next value") : "Change this value"}</p>
        <div className="value-fields">
          {input("name", "What was measured", { list: `${id}-names` })}
          {input("result", "Result", { inputMode: isWord ? "text" : "decimal" })}
          {input("unit", "Unit", { list: `${id}-units` })}
          {input("range", "The lab's range (can stay empty)")}
        </div>
        <datalist id={`${id}-names`}>
          {names.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <datalist id={`${id}-units`}>
          {units.map((unit) => (
            <option key={unit} value={unit} />
          ))}
        </datalist>
        {problem && (
          <p id={`${id}-problem`} role="alert" className="form-msg alert-msg">
            {problem.message}
          </p>
        )}
        {doubts.length > 0 && !problem && (
          <div ref={again} className="card warn">
            <div role="alert" className="meta">
              <strong className="row-title">Look at this again. It is not in the list yet.</strong>
              {doubts.map((doubt) => (
                <p key={doubt}>{doubt}</p>
              ))}
            </div>
            <button type="button" disabled={saving} onClick={() => submitLine(undefined, true)} className="btn btn-secondary btn-block">
              The report says so: {isNew ? "add it" : "keep it"}
            </button>
          </div>
        )}
        {/* A phone's keyboard for numbers has no sign for less, and no letters. */}
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            flushSync(() => setWord(!isWord));
            focus("result");
          }}
          className="btn btn-quiet btn-inline touch-only"
        >
          {isWord ? "Type the result with numbers" : "Type the result with < or a word"}
        </button>
        <p id={`${id}-reads`} className="meta value-reads">
          {reads ? (
            <>
              The app reads: <strong className="term">{valueLine(reads)}</strong>
              {reads.range !== undefined && `, the lab's range: ${reads.range}`}
            </>
          ) : (
            "A result is a number, such as 5.6 or 5,6, or <5, or a word such as negative."
          )}
        </p>
        {draft.unitFrom !== null && draft.unit !== "" && <p className="meta">{draft.unitFrom}</p>}
        {note && <p className="meta">{note}</p>}
        <div className="btn-row">
          <button type="submit" aria-disabled={saving} className="btn btn-secondary">
            {isNew ? "Add to the list" : "Change it"}
          </button>
          {(!isNew || !isDone) && (
            <button type="button" disabled={saving} onClick={leaveLine} className="btn btn-quiet">
              {isNew ? "Clear" : "Leave it as it was"}
            </button>
          )}
        </div>
        <p className="meta key-hint">Enter goes to the next field, and then to the next value. On an empty line it goes to Save.</p>
      </form>
      <div className="value-said">
        {/* There before it says something, or a screen reader misses it. */}
        <p role="status" className={said === "" ? "sr-only" : "form-msg status-msg"}>{said}</p>
        {removed && (
          <button
            ref={putBack}
            type="button"
            disabled={saving}
            onClick={() => {
              const { lines } = latest.current;
              set({ ...latest.current, lines: [...lines.slice(0, removed.at), removed.line, ...lines.slice(removed.at)] });
              settle(`Put back: ${valueLine(asLine(removed.line))}.`);
              after.current = { row: removed.line.key };
            }}
            className="btn btn-quiet btn-accent"
          >
            Put it back
          </button>
        )}
      </div>
      {lines.length > 0 && (
        <div>
          <p id={`${id}-list`} className="legend">
            The list: {countText(lines.length)}, not saved until you {isChild ? "send" : "save"} it
          </p>
          <ul ref={list} aria-labelledby={`${id}-list`} className="list">
            {lines.map((line) => (
              <li key={line.key} data-row={line.key}>
                <ReportValueText value={asLine(line)}>{line.key === draft.key && <p className="meta">You are changing this one above.</p>}</ReportValueText>
                {line.key !== draft.key && (
                  <div className="value-acts">
                    <button type="button" disabled={saving} aria-label={`Change ${valueLine(asLine(line))}`} onClick={() => changeLine(line)} className="btn btn-quiet btn-accent">
                      Change
                    </button>
                    <button type="button" disabled={saving} aria-label={`Remove ${valueLine(asLine(line))}`} onClick={() => removeLine(line)} className="btn btn-danger">
                      Remove
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!isChild && live?.asked && <p className="form-msg status-msg lost-msg">{child} asked for a change to these values, which waits in Proposals. Saving yours ends it.</p>}
      <SaveProblem what="list of values" changed={changed} pending={saving} error={error} onLoad={() => live && load(current, { ...typed, values: typedFrom(live.values) })}>
        {live?.values.length ? (
          <ul className="list">
            {live.values.map((value) => (
              <li key={value.id}>
                <ReportValueText value={value} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="meta">It is empty.</p>
        )}
      </SaveProblem>
      <NoConnection saving={saving} />
      <div className="btn-row">
        <button ref={saver} type="button" aria-disabled={saving} onClick={() => void saveAll()} className="btn btn-primary btn-lg">
          {saving ? "Saving…" : `${isChild ? "Send" : "Save"}${count > 0 ? ` ${countText(count)}` : ""}${isChild ? " to a Parent" : ""}`}
        </button>
        <button type="button" disabled={saving} onClick={onLeave} className="btn btn-secondary btn-lg">
          Cancel
        </button>
      </div>
      {isChild && <p className="meta">A Parent looks at them beside the file first. Nothing changes until a Parent says yes.</p>}
    </div>
  );
}
