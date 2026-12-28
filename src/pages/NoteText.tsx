import { useMemo } from "react";
import { isHeading } from "../lib/recipeLines";

// The text of a Note as somebody typed it, with each line, number and mark of it. A short
// line that ends with a colon is a heading, as in a Recipe. A link stays text: whoever
// wants to open one sees where it goes before they copy it.
export function NoteText({ text }: { text: string }) {
  const parts = useMemo(() => partsOf(text), [text]);
  return parts.map(({ heading, lines }, i) => (
    <div key={i} className="section">
      {heading !== null && <h2 dir="auto" className="cook-head">{heading}</h2>}
      {lines !== "" && <p dir="auto" className="event-text">{lines}</p>}
    </div>
  ));
}

type Part = { heading: string | null; lines: string };
export function partsOf(text: string): Part[] {
  const parts: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  for (const line of text.split("\n")) {
    if (isHeading(line.trim())) parts.push({ heading: line.trim(), lines: [] });
    else parts.at(-1)!.lines.push(line);
  }
  // An empty line beside a heading is the space that a heading has anyway.
  return parts.map(({ heading, lines }) => ({ heading, lines: lines.join("\n").replace(/^\n+|\n+$/g, "") })).filter(({ heading, lines }) => heading !== null || lines !== "");
}
