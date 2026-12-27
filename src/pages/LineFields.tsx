import { useEffect, useRef, type KeyboardEvent } from "react";

// Lines to type in a form, one under the other: the subtasks of a Task and the
// sections of a Project.

// `key` holds a line in its place on the page; one that is new has no id yet.
export type TypedLine = { key: string; id?: string; title: string };

let lines = 0;
const newLine = (): TypedLine => ({ key: `new ${++lines}`, title: "" });

type Props = {
  legend: string;
  // What one is called, in a sentence: "subtask".
  one: string;
  value: TypedLine[];
  onChange: (value: TypedLine[]) => void;
  disabled: boolean;
  // Whether their order is the Member's to change.
  canMove?: boolean;
};

export function LineFields({ legend, one, value, onChange, disabled, canMove = false }: Props) {
  const name = one[0].toUpperCase() + one.slice(1);

  // Where the focus goes once the lines have changed: into the field of a line, or
  // to its button to move it on, which its first place has none of.
  const next = useRef<{ key: string; toMove?: boolean } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (next.current === null) return;
    const { key, toMove } = next.current;
    const line = [...(list.current?.querySelectorAll<HTMLElement>("li") ?? [])].find((li) => li.dataset.line === key);
    ((toMove && line?.querySelector<HTMLElement>("[data-move]")) || line?.querySelector("input") || addButton.current)?.focus();
    next.current = null;
  }, [value]);

  function add(after = value.length) {
    const line = newLine();
    next.current = { key: line.key };
    onChange([...value.slice(0, after), line, ...value.slice(after)]);
  }
  function remove(at: number) {
    const rest = value.filter((_, i) => i !== at);
    next.current = { key: (rest[at] ?? rest[at - 1])?.key ?? "none" };
    onChange(rest);
  }
  function moveUp(at: number) {
    next.current = { key: value[at].key, toMove: true };
    onChange([...value.slice(0, at - 1), value[at], value[at - 1], ...value.slice(at + 1)]);
  }
  // Enter goes to a line of its own, as in a list, and does not save.
  function onEnter(e: KeyboardEvent, at: number) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!disabled && value[at].title.trim() !== "") add(at + 1);
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="legend">{legend}</legend>
      <ul ref={list} className="subtask-fields">
        {value.map(({ key, title }, i) => (
          <li key={key} data-line={key}>
            <input
              aria-label={`${name} ${i + 1}`}
              autoComplete="off"
              enterKeyHint="next"
              value={title}
              onChange={(e) => onChange(value.map((line) => (line.key === key ? { ...line, title: e.target.value } : line)))}
              onKeyDown={(e) => onEnter(e, i)}
              readOnly={disabled}
              className="input"
            />
            {canMove && i > 0 && (
              <button type="button" data-move aria-label={`Move ${one} ${i + 1} up`} disabled={disabled} onClick={() => moveUp(i)} className="btn btn-quiet btn-remove">
                ↑
              </button>
            )}
            <button type="button" aria-label={`Remove ${one} ${i + 1}`} disabled={disabled} onClick={() => remove(i)} className="btn btn-quiet btn-remove">
              ×
            </button>
          </li>
        ))}
      </ul>
      <button ref={addButton} type="button" disabled={disabled} onClick={() => add()} className="btn btn-secondary btn-inline">
        Add a {one}
      </button>
    </fieldset>
  );
}
