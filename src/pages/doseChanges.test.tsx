import { act, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { DoseChangesProvider, useChangeOf, useDoseChanges } from "./doseChanges";

it("a change that is past does not take a newer one with it that is on its way", () => {
  let keep!: ReturnType<typeof useChangeOf>["keep"];
  function Row({ marks }: { marks: string[] }) {
    const { unsaved } = useDoseChanges();
    const { change, keep: keepIt } = useChangeOf("white", marks, false);
    keep = keepIt;
    // The Member tries again just as the row says that the first try is past.
    useLayoutEffect(() => {
      if (marks.length > 0) keep({ isRunning: true });
    }, [marks]);
    return <p>{[unsaved && "unsaved", change?.isRunning && "running"].filter(Boolean).join(", ") || "nothing"}</p>;
  }
  const page = (marks: string[]) => (
    <MemoryRouter>
      <DoseChangesProvider>
        <Row marks={marks} />
      </DoseChangesProvider>
    </MemoryRouter>
  );
  const { rerender } = render(page([]));
  act(() => keep({ isRunning: false }));
  expect(screen.getByText("unsaved")).toBeInTheDocument();
  rerender(page(["theirs"]));
  expect(screen.getByText("unsaved, running")).toBeInTheDocument();
  act(() => keep(null));
  expect(screen.getByText("nothing")).toBeInTheDocument();
});
