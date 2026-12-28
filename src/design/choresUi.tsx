import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { REPEATS_NAMES } from "../../convex/lib/repeat";
import { formatWhen } from "../lib/time";
import { Empty } from "./Empty";
import { Icon } from "./Icon";
import { withOutcome, type Outcome, type Place } from "./outcome";

// What the Chores and Rewards pages, and Home, share.

export type Chore = FunctionReturnType<typeof api.chores.list>["chores"][number];

export const pointsText = (n: number) => `${n} ${n === 1 ? "Point" : "Points"}`;

// A Chore's title, and its Points, whose it is, when it is due and how often.
export function ChoreText({ c, who }: { c: Chore; who?: string }) {
  const details = [
    pointsText(c.points),
    who ?? c.assigneeName ?? (c.assigneeId ? "a removed Member" : "any Child"),
    ...(c.dueAt === undefined ? [] : [`due ${formatWhen(c.dueAt)}`]),
    ...(c.repeats === "never" ? [] : [REPEATS_NAMES[c.repeats].toLowerCase()]),
  ];
  return (
    <div className="min-w-0">
      <p className="row-title">{c.title}</p>
      <p className="meta">{details.join(" · ")}</p>
    </div>
  );
}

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

// A titled list of cards, one per item, saying so when it is empty. `outcome` is what came
// of the last press on one of them.
export function Group<T extends { _id: string }>({
  title,
  empty,
  items,
  outcome,
  children,
}: {
  title: string;
  empty: string;
  items: T[];
  outcome: Outcome | null;
  children: (item: T, place: Place) => ReactNode;
}) {
  const cards = items.map((item, at) => (
    <li key={item._id} className="card">
      {children(item, { list: title, at })}
    </li>
  ));
  return (
    <div className="section">
      <h2>{title}</h2>
      {items.length === 0 && <Empty icon="chores">{empty}</Empty>}
      <ul aria-label={title} className="cards">
        {withOutcome(title, cards, outcome)}
      </ul>
    </div>
  );
}

// What the page says of a change: that it waits for a Parent, or that it is done.
export const saidOf = ({ status }: { status: string }, done: string): string => (status === "proposed" ? "Sent to a Parent as a Proposal." : done);

export function YourPoints({ points }: { points: number }) {
  return (
    <p className="callout">
      <span className="callout-star">
        <Icon name="star" />
      </span>
      <span>
        You have <strong>{pointsText(points)}</strong>.
      </span>
    </p>
  );
}
