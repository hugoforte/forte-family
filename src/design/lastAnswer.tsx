import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { whatFailed } from "../lib/errors";

// Says that something shown is old, until what it hands back is called.
const SayOld = createContext<() => () => void>(() => () => {});

// useQuery for a page that has a form beside its list: when the list fails to load anew,
// the last answer to the same question stays, and so does what is typed. What the backend
// refuses still closes the page, and so does a list that never loaded.
export function useLastAnswer<Q extends FunctionReference<"query">>(query: Q, args: FunctionArgs<Q> | "skip"): FunctionReturnType<Q> | undefined {
  // Both are new objects at each render, and a new question each time would never be answered.
  const asked = args === "skip" ? null : `${getFunctionName(query)} ${JSON.stringify(args)}`;
  const queries = useMemo((): RequestForQueries => (args === "skip" ? {} : { answer: { query, args } }), [asked]);
  const answer = useQueries(queries).answer as FunctionReturnType<Q> | Error | undefined;
  const last = useRef<{ asked: string | null; answer: FunctionReturnType<Q> }>(undefined);
  if (answer !== undefined && !(answer instanceof Error)) last.current = { asked, answer };
  const kept = last.current?.asked === asked && !(answer instanceof ConvexError) ? last.current : undefined;

  const isOld = answer instanceof Error && kept !== undefined;
  const sayOld = useContext(SayOld);
  useEffect(() => (isOld ? sayOld() : undefined), [isOld, sayOld]);
  // No boundary catches it, and none logs it.
  useEffect(() => {
    if (isOld) console.error(`${getFunctionName(query)} could not load anew: ${whatFailed(answer)}`);
  }, [isOld]);

  if (answer instanceof Error && !kept) throw answer;
  return answer instanceof Error ? kept?.answer : answer;
}

// Around a page: says once, above it, that something on it is old.
export function OldState({ children }: { children: ReactNode }) {
  const [old, setOld] = useState(0);
  const sayOld = useMemo(
    () => () => {
      setOld((n) => n + 1);
      return () => setOld((n) => n - 1);
    },
    [],
  );
  return (
    <SayOld value={sayOld}>
      {old > 0 && (
        <p role="alert" className="form-msg alert-msg">
          The newest state could not load, so what is shown here may be old.
        </p>
      )}
      {children}
    </SayOld>
  );
}
