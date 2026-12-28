import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";

export type Members = FunctionReturnType<typeof api.members.list>;
const QUERIES: RequestForQueries = { members: { query: api.members.list, args: {} } };

// The Members, for a page with a form. Not useQuery, which throws: the form would go when
// they do not load, and take along what is typed in it. `isLost` until they are back.
export function useMembers(): { members: Members | undefined; isLost: boolean } {
  const listed = useQueries(QUERIES).members as Members | Error | undefined;
  return listed instanceof Error ? { members: undefined, isLost: true } : { members: listed, isLost: false };
}

// Says so in the form. `stops` is what the form cannot do until then: it asks by name
// before anybody new sees something, so without the names it shows nothing to anybody new.
export function NamesLost({ id, what = "The names of the Family", stops }: { id?: string; what?: string; stops?: string | false }) {
  return (
    <p id={id} role="alert" className="form-msg alert-msg">
      {what} could not load.
      {stops && ` ${stops} What you wrote is still here. Try again in a moment.`}
    </p>
  );
}

// In the list of whom something is for, while it is for somebody whose name is not here:
// without it the list would show its first name as the one that was chosen. `isGone` when
// the names are here and that one is not among them.
export function UnnamedOption({ id, isLost, isGone = false }: { id: string; isLost: boolean; isGone?: boolean }) {
  return <option value={id}>{isGone ? "No longer in the Family" : isLost ? "A name that is not here" : "Loading…"}</option>;
}
