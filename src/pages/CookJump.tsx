import { useRef, type RefObject } from "react";

const PARTS = ["Ingredients", "Steps"] as const;
type Part = (typeof PARTS)[number];

// For whoever cooks by a phone, with wet hands: two large buttons that stay under the thumb.
// Each goes to its part of the Recipe, to where one was in it when the other was pressed.
// Pressed again it goes to the start. Nothing moves by itself, and nothing slides.
export function CookJump({ headings }: { headings: Record<Part, RefObject<HTMLHeadingElement | null>> }) {
  // How far below its heading the top of the window was in each.
  const left = useRef<Partial<Record<Part, number>>>({});
  const pressed = useRef<Part | null>(null);
  const topOf = (part: Part) => headings[part].current!.getBoundingClientRect().top;

  function go(part: Part) {
    // Below few Ingredients the steps begin high up, also for whoever went to the Ingredients.
    const edge = pressed.current === "Ingredients" ? 0 : window.innerHeight / 4;
    const here: Part = topOf("Steps") <= edge ? "Steps" : "Ingredients";
    pressed.current = part;
    if (here !== part) left.current[here] = -topOf(here);
    const further = here === part ? 0 : (left.current[part] ?? 0);
    // A screen reader goes on from there, and the place does not change with it.
    headings[part].current!.focus({ preventScroll: true });
    if (further > 0) window.scrollTo({ top: window.scrollY + topOf(part) + further, behavior: "instant" });
    else headings[part].current!.scrollIntoView({ block: "start", behavior: "instant" });
  }

  return (
    <div role="group" aria-label="Go to" className="cook-jump">
      {PARTS.map((part) => (
        <button key={part} type="button" onClick={() => go(part)} className="btn btn-secondary">
          {part}
        </button>
      ))}
    </div>
  );
}
