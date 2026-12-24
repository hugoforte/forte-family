import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";

// What the Chores and Rewards pages share.

export const pointsText = (n: number) => `${n} ${n === 1 ? "Point" : "Points"}`;

// A form's own submit button is aria-disabled while it saves, not disabled: a
// browser takes the focus from a disabled button, and a refused save would
// leave the keyboard at the top of the page.
const button = "min-h-11 rounded-lg px-4 font-medium disabled:opacity-60 aria-disabled:opacity-60";
export const primary = `${button} bg-brand-700 text-white`;
export const secondary = `${button} border border-stone-300`;
export const input = "mt-1 block min-h-11 w-full rounded-md border border-stone-300 px-3";

// Chores and Rewards are one tab, with one page each.
export function ChoresNav() {
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex min-h-11 flex-1 items-center justify-center rounded-md text-sm font-medium ${isActive ? "bg-white text-brand-700 shadow-sm" : "text-stone-600"}`;
  return (
    <nav aria-label="Chores and Rewards" className="flex gap-1 rounded-lg bg-stone-100 p-1">
      <NavLink to="/chores" end className={link}>
        Chores
      </NavLink>
      <NavLink to="/chores/rewards" className={link}>
        Rewards
      </NavLink>
    </nav>
  );
}

// A titled list of cards, one per item, saying so when it is empty.
export function Group<T extends { _id: string }>({
  title,
  empty,
  items,
  children,
}: {
  title: string;
  empty: string;
  items: T[];
  children: (item: T) => ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {items.length === 0 && <p className="text-sm text-stone-600">{empty}</p>}
      <ul aria-label={title} className="space-y-3">
        {items.map((item) => (
          <li key={item._id} className="space-y-3 rounded-lg bg-white p-4">
            {children(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function YourPoints({ points }: { points: number }) {
  return (
    <p className="rounded-lg bg-brand-50 p-4 text-lg">
      You have <strong>{pointsText(points)}</strong>.
    </p>
  );
}
