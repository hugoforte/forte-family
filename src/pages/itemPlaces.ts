import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { OTHER, type Aisle, type AisleInOrder } from "../../convex/lib/aisles";

// Where each row of the Shopping List stands. Rows come to their places when the page
// opens or is looked at again, and at the moment that the viewer's own ticks, new
// Items or form are over, or what somebody else got leaves: rows move then anyway. Between two such moments
// nothing that anybody does puts one row above another: what is new stands at the end
// (NEW), and a changed Aisle or order waits.

export const NEW = "new";
export type Group<Row> = { aisle: Aisle | typeof NEW; rows: Row[] };

type Places = { order: readonly Aisle[]; aisles: ReadonlyMap<string, Aisle>; hasHeads: boolean; looks: number };

export function usePlaces<Row extends { item: { _id: string; aisle: Aisle } }>(rows: Row[], order: readonly AisleInOrder[], isBusy: boolean): { groups: Group<Row>[]; hasHeads: boolean } {
  const kept = useRef<Places | null>(null);
  const wasBusy = useRef(isBusy);
  const [looks, look] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    // Also as it goes out of sight, when nobody sees it.
    const onChange = () => look();
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  let places = kept.current;
  if (!places || (!isBusy && (wasBusy.current || places.looks !== looks))) {
    const aisles = new Map(rows.map(({ item }) => [item._id, item.aisle]));
    // One Aisle alone needs no name: the list is as it is without any.
    places = { order: [...order, OTHER], aisles, hasHeads: new Set(aisles.values()).size > 1, looks };
  }
  // What left has no place any more: when it comes back, it is new.
  const here = new Set(rows.map(({ item }) => item._id));
  const now = { ...places, aisles: new Map([...places.aisles].filter(([id]) => here.has(id))) };
  useLayoutEffect(() => {
    kept.current = now;
    wasBusy.current = isBusy;
  });

  const groups = [...now.order, NEW as typeof NEW].map((aisle) => ({ aisle, rows: rows.filter(({ item }) => (now.aisles.get(item._id) ?? NEW) === aisle) }));
  return { groups: groups.filter((group) => group.rows.length > 0), hasHeads: now.hasHeads };
}
