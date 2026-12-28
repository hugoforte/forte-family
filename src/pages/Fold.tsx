import type { ReactNode } from "react";

// A part of a page of Meetings that is behind a button.
export function Fold({ name, isOpen, onToggle, children }: { name: string; isOpen: boolean; onToggle: (open: boolean) => void; children: ReactNode }) {
  return (
    <div className="section fold">
      <div className="section-head">
        <h2>{name}</h2>
        <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"}: ${name}`} onClick={() => onToggle(!isOpen)} className="btn btn-quiet btn-accent">
          {isOpen ? "Hide" : "Show"}
        </button>
      </div>
      {isOpen && children}
    </div>
  );
}
