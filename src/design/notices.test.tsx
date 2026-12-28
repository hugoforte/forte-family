import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PagePart, ShowNothingOnError } from "./notices";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const Fails = ({ error }: { error: Error }): never => {
  throw error;
};

// React's own log, which main.tsx takes the place of, is not these parts'.
it.each([
  ["a text that could not be read", new SyntaxError("\"Kim's surprise\" is not valid JSON"), "SyntaxError"],
  ["the backend", new Error("[CONVEX Q(tasks:list)] [Request ID: 0123abc] Server Error\nUncaught Error: Kim's surprise"), "[CONVEX Q(tasks:list)] [Request ID: 0123abc] Server Error"],
])("a part of a page and a notice name what failed in the log, and quote nothing of %s", (_, error, what) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <>
      <PagePart what="The list" failed={(message) => message}>
        <Fails error={error} />
      </PagePart>
      <ShowNothingOnError what="count">
        <Fails error={error} />
      </ShowNothingOnError>
    </>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("The list could not load.");
  const own = log.mock.calls.filter(([first]) => /could not load/.test(String(first)));
  expect(own).toEqual([[`The list could not load: ${what}`], [`The count could not load: ${what}`]]);
});
