import { useState } from "react";

// What a form is about to add, for whoever looks whether it is right: the first
// ones, and the rest when they are asked for.
const FIRST_SHOWN = 20;
export function ShortList({ label, rows }: { label: string; rows: { key: string | number; title: string; meta?: string }[] }) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? rows : rows.slice(0, FIRST_SHOWN);
  if (rows.length === 0) return null;
  return (
    <>
      <ul aria-label={label} className="list">
        {shown.map(({ key, title, meta }) => (
          <li key={key}>
            <p className="task-text">
              <span dir="auto" className="row-title subline">{title}</span>
              {meta && <span className="meta">{meta}</span>}
            </p>
          </li>
        ))}
      </ul>
      {rows.length > FIRST_SHOWN && (
        <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className="btn btn-secondary btn-block">
          {showsAll ? "Show fewer" : `Show all ${rows.length.toLocaleString("en-US")}`}
        </button>
      )}
    </>
  );
}
