// What an Agent put on the Shopping List in one go, by mistake perhaps: a person who
// reads a message wrong adds a line, and an Agent forty.

export type OfAgent = { addedBy?: { _id: string; name: string }; byAgent: boolean; listedAt: number; mayChange: boolean };
// `key` tells the Agents apart, which two Members of one name do not.
export type Go<T> = { key: string; agent: string; items: T[]; at: number };

// Fewer than this are taken off one by one.
export const LEAST_IN_A_GO = 10;
// What came longer after the one before it was another go.
export const GO_GAP_MS = 10 * 60_000;
// Who wants it off the list says so by then.
export const GO_SHOWN_MS = 24 * 60 * 60_000;

// The last go of each Agent, the latest first, of what the viewer may take off. `at` is
// when it ended.
export function lastGoes<T extends OfAgent>(open: readonly T[], viewerId: string, now: number): Go<T>[] {
  const byAgent = new Map<string, T[]>();
  for (const item of [...open].sort((a, b) => b.listedAt - a.listedAt)) {
    if (!item.byAgent || !item.mayChange || item.listedAt <= now - GO_SHOWN_MS) continue;
    const agent = item.addedBy?._id ?? "";
    const go = byAgent.get(agent) ?? [];
    byAgent.set(agent, go);
    // An older go of the same Agent waits until this one is off the list.
    if (go.length === 0 || go.at(-1)!.listedAt - item.listedAt <= GO_GAP_MS) go.push(item);
  }
  const nameOf = ({ addedBy }: T) => (!addedBy ? "The Family Agent" : addedBy._id === viewerId ? "Your Agent" : `${addedBy.name}'s Agent`);
  return [...byAgent].filter(([, items]) => items.length >= LEAST_IN_A_GO).map(([key, items]) => ({ key, agent: nameOf(items[0]), items, at: items[0].listedAt }));
}
