import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { toLocalInput } from "../lib/time";
import { openForm } from "./openForm";

// The form of a Visit that is open. A note can be long.

export type Visit = FunctionReturnType<typeof api.health.visit>;
export type TypedVisit = { kind: string; with: string; when: string; note: string };

export const {
  Provider: OpenVisitProvider,
  useOpen: useOpenVisit,
  useUnsaved: useUnsavedVisit,
} = openForm<Visit, TypedVisit>({
  typedOf: (visit) =>
    visit ? { kind: visit.kind, with: visit.with, when: toLocalInput(visit.at), note: visit.note ?? "" } : { kind: "doctor", with: "", when: "", note: "" },
  isSame: (a, b) => a.kind === b.kind && a.with === b.with && a.when === b.when && a.note === b.note,
});
