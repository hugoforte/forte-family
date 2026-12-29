import { useMemo, type Ref } from "react";
import { partsOf } from "../lib/recipeLines";

export const hasLines = (text: string) => partsOf(text).some(({ lines }) => lines.length > 0);

// The Ingredients or the steps of a Recipe, line by line under their headings, in the
// size to cook with. With `asTyped` the bullets and numbers in front stay: one step can
// speak of another by its number. `headingRef` is for whatever goes there.
export function RecipeText({ name, text, asTyped = false, headingRef }: { name: string; text: string; asTyped?: boolean; headingRef?: Ref<HTMLHeadingElement> }) {
  const parts = useMemo(() => partsOf(text, asTyped), [text, asTyped]);
  return (
    <div className="section">
      <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{name}</h2>
      {parts.length === 0 && <p className="meta">None yet.</p>}
      {parts.map(({ heading, lines }, i) => (
        <div key={i} className="section">
          {heading !== null && <h3 dir="auto" className="cook-head">{heading}</h3>}
          {lines.length > 0 && (
            <ul aria-label={heading === null ? name : `${name}: ${heading}`} className="list cook">
              {lines.map(({ number, text }) => (
                <li key={number} dir="auto">
                  {text}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
