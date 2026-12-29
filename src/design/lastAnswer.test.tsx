import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { OldState, useLastAnswer } from "./lastAnswer";

// Each answer by whose it is, and what was asked at each render.
const [answers, asked] = vi.hoisted(() => [{} as Record<string, unknown>, [] as object[]]);
vi.mock("convex/react", () => ({
  useQueries: (queries: Record<string, { args: { memberId: string } }>) => {
    asked.push(queries);
    return Object.fromEntries(Object.entries(queries).map(([name, { args }]) => [name, answers[args.memberId]]));
  },
}));

const FAILED = new Error("Server Error");
function Points({ of }: { of: string }) {
  const answer = useLastAnswer(api.chores.pointsHistory, { memberId: of as Id<"members"> });
  return <p>{answer === undefined ? "Loading…" : String(answer)}</p>;
}
const page = (...of: string[]) => (
  <OldState>
    {of.map((one, at) => (
      <Points key={at} of={one} />
    ))}
  </OldState>
);

beforeEach(() => {
  Object.assign(answers, { theo: "12 Points", mia: "3 Points" });
  asked.length = 0;
});

it("asks the same question once, however often the page renders", () => {
  const { rerender } = render(page("theo"));
  rerender(page("theo"));
  rerender(page("theo"));
  expect(new Set(asked).size).toBe(1);
  rerender(page("mia"));
  expect(new Set(asked).size).toBe(2);
});

it("never gives the last answer to another question", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { rerender } = render(page("theo"));
  answers.mia = undefined;
  rerender(page("mia"));
  expect(screen.getByText("Loading…")).toBeInTheDocument();
  answers.mia = FAILED;
  expect(() => rerender(page("mia"))).toThrow("Server Error");
});

it("says once that something is old, until none is, and leaves a line of it in the log", () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const { rerender } = render(page("theo", "mia"));
  Object.assign(answers, { theo: FAILED, mia: FAILED });
  rerender(page("theo", "mia"));
  expect(logged.mock.calls).toEqual([["chores:pointsHistory could not load anew: Error"], ["chores:pointsHistory could not load anew: Error"]]);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByText("12 Points")).toBeInTheDocument();
  answers.theo = "13 Points";
  rerender(page("theo", "mia"));
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  answers.mia = "3 Points";
  rerender(page("theo", "mia"));
  expect(screen.queryByRole("alert")).toBeNull();
});
