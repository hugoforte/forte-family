// The way from the page "Your Agent" to the Access of that Agent, and back: the state of the
// address says whose Agent it is, by the Member's id alone.
export const toAccessOf = (memberId: string) => ({ to: "/access", state: { agentOf: memberId } });

export function agentIn(state: unknown): string | null {
  const agentOf = (state as { agentOf?: unknown } | null | undefined)?.agentOf;
  return typeof agentOf === "string" ? agentOf : null;
}
