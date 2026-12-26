import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Empty } from "./Empty";

// What the Chores and Rewards pages share.

export const pointsText = (n: number) => `${n} ${n === 1 ? "Point" : "Points"}`;

// Chores and Rewards are one tab, with one page each.
export function ChoresNav() {
  return (
    <nav aria-label="Chores and Rewards" className="seg">
      <NavLink to="/chores" end>
        Chores
      </NavLink>
      <NavLink to="/chores/rewards">Rewards</NavLink>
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
    <div className="section">
      <h2>{title}</h2>
      {items.length === 0 && <Empty>{empty}</Empty>}
      <ul aria-label={title} className="cards">
        {items.map((item) => (
          <li key={item._id} className="card">
            {children(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function YourPoints({ points }: { points: number }) {
  return (
    <p className="callout">
      You have <strong>{pointsText(points)}</strong>.
    </p>
  );
}
