import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  members: [] as unknown[] | Error,
  calls: [] as [string, unknown][],
  failure: null as Error | null,
  // What tasks:thatGo answers, or throws, and for whom it was asked.
  thatGo: undefined as { privateTasks: number | null } | Error | undefined,
  askedFor: [] as string[],
}));

vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  const listed = () => {
    if (state.members instanceof Error) throw state.members;
    return state.members;
  };
  return {
    useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
      const name = getFunctionName(query);
      if (name === "members:list") return listed();
      if (name === "aiWork:status") return undefined;
      throw new Error(`Unexpected query ${name}`);
    },
    useQueries: queriesFrom((query, args) => {
      if (getFunctionName(query) === "members:list") return listed();
      if (getFunctionName(query) !== "tasks:thatGo") throw new Error("Unexpected query");
      state.askedFor.push((args as { memberId: string }).memberId);
      if (state.thatGo instanceof Error) throw state.thatGo;
      return state.thatGo;
    }),
    useMutation: (fn: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
      state.calls.push([getFunctionName(fn), args]);
      if (state.failure) throw state.failure;
      return "robin";
    },
  };
});

import { SignInSetupWarning } from "../design/SignInSetupWarning";
import { Family } from "./Family";

const parent = { _id: "pat", name: "Pat", role: "parent" } as Doc<"members">;
const pat = { _id: "pat", name: "Pat", role: "parent", email: "pat@example.org", signedIn: true, signedInBefore: true };
const robin = { _id: "robin", name: "Robin", role: "child", email: "robin@example.org", signedIn: false, signedInBefore: false };
const failed = (reason: string) => ({ ...robin, signInSetup: { status: "failed", reason } });

const show = () => render(<Family viewer={parent} />, { wrapper: MemoryRouter });
const rowOf = (name: string) => within(screen.getByRole("list", { name: "Members" })).getByText(name).closest("li")!;

afterEach(() => {
  cleanup();
  state.members = [];
  state.calls = [];
  state.failure = null;
  state.thatGo = undefined;
  state.askedFor = [];
});

describe("removing a Member", () => {
  const alex = { ...pat, _id: "alex", name: "Alex" };
  const MAYBE = "If they have Private Tasks, Projects, templates or Notes, those are deleted too.";
  const NOTES = "If they have Private Notes, those are deleted too.";

  it.each([
    ["how many Private Tasks of a Child go", robin, { privateTasks: 3, privateProjects: 0 }, `Remove Robin from the Family? Deleted too: 3 Private Tasks. ${NOTES} What they shared stays.`],
    ["how many Private Projects go with theirs", robin, { privateTasks: 1, privateProjects: 2 }, `Remove Robin from the Family? Deleted too: 1 Private Task and 2 Private Projects. ${NOTES} What they shared stays.`],
    ["how many Private templates go, too", robin, { privateTasks: 1, privateProjects: 2, privateTemplates: 3 }, `Remove Robin from the Family? Deleted too: 1 Private Task, 2 Private Projects, and 3 Private templates. ${NOTES} What they shared stays.`],
    ["it of one Private template alone", robin, { privateTasks: 0, privateProjects: 0, privateTemplates: 1 }, `Remove Robin from the Family? Deleted too: 1 Private template. ${NOTES} What they shared stays.`],
    ["it of a Project without a Task", robin, { privateTasks: 0, privateProjects: 1 }, `Remove Robin from the Family? Deleted too: 1 Private Project. ${NOTES} What they shared stays.`],
    ["nothing of Tasks where none goes", robin, { privateTasks: 0, privateProjects: 0 }, `Remove Robin from the Family? ${NOTES}`],
    ["that some may go where there is no number", robin, { privateTasks: null, privateProjects: null }, `Remove Robin from the Family? ${MAYBE}`],
    ["that some may go while it is not known", robin, undefined, `Remove Robin from the Family? ${MAYBE}`],
    ["that some may go where this Parent has no Access", robin, new ConvexError("No Access to Tasks"), `Remove Robin from the Family? ${MAYBE}`],
    ["the same of every Parent, whether there are any or not", alex, undefined, `Remove Alex from the Family? ${MAYBE}`],
  ])("says %s, and does it on a yes", (_, member, thatGo, question) => {
    const confirmed = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    state.members = [pat, member];
    state.thatGo = thatGo;
    show();
    const press = () => fireEvent.click(within(rowOf(member.name)).getByRole("button", { name: "Remove" }));
    press();
    expect(confirmed).toHaveBeenLastCalledWith(question);
    expect(state.calls).toEqual([]);
    press();
    expect(state.calls).toEqual([["members:remove", { memberId: member._id }]]);
    confirmed.mockRestore();
  });

  it("asks for that of the Children alone, and only for a Parent", () => {
    state.members = [pat, alex, robin];
    show();
    expect(new Set(state.askedFor)).toEqual(new Set(["robin"]));
    cleanup();
    state.askedFor = [];
    render(<Family viewer={{ _id: "robin", name: "Robin", role: "child" } as Doc<"members">} />, { wrapper: MemoryRouter });
    expect(state.askedFor).toEqual([]);
  });
});

describe("the Family page while the Members do not load", () => {
  it("keeps the form with what is typed, and adds a Member", async () => {
    state.members = [pat];
    const { rerender } = show();
    const again = (members: unknown[] | Error) => {
      state.members = members;
      rerender(<Family viewer={parent} />);
    };
    expect(screen.queryByRole("alert")).toBeNull();
    const form = within(screen.getByRole("form", { name: "Add a Member" }));
    fireEvent.change(form.getByLabelText("Name"), { target: { value: "Robin" } });
    fireEvent.change(form.getByLabelText("Email address"), { target: { value: "robin@example.org" } });
    again(new Error("Server Error"));
    expect(screen.getByRole("alert")).toHaveTextContent(/^The Members could not load\.$/);
    // An empty list would say that there are none.
    expect(screen.queryByRole("list", { name: "Members" })).toBeNull();
    expect(form.getByLabelText("Name")).toHaveValue("Robin");
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("status")).toHaveTextContent("Robin was added.");
    expect(state.calls).toEqual([["members:add", { name: "Robin", email: "robin@example.org", role: "child" }]]);
    again([pat, robin]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rowOf("Robin")).toHaveTextContent("not signed in yet");
  });
});

describe("the Family page", () => {
  const UNAVAILABLE =
    "Robin is in the Family, but the sign-in service did not work, so they may not be able to sign in yet. Tap Set up sign-in to try again. There is no need to add them again.";

  it("follows a new Member's sign-in from added to ready, or to what went wrong", async () => {
    state.members = [pat];
    const { rerender } = show();
    const again = (members: unknown[]) => {
      state.members = members;
      rerender(<Family viewer={parent} />);
    };
    const form = within(screen.getByRole("form", { name: "Add a Member" }));
    fireEvent.change(form.getByLabelText("Name"), { target: { value: "Robin" } });
    fireEvent.change(form.getByLabelText("Email address"), { target: { value: "robin@example.org" } });
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("status")).toHaveTextContent("Robin was added.");
    expect(state.calls).toEqual([["members:add", { name: "Robin", email: "robin@example.org", role: "child" }]]);

    again([pat, { ...robin, signInSetup: { status: "running" } }]);
    expect(form.getByRole("status")).toHaveTextContent("Robin was added. Setting up their sign-in…");
    again([pat, failed("unavailable")]);
    expect(form.getByRole("alert")).toHaveTextContent(UNAVAILABLE);
    expect(form.queryByRole("status")).toBeNull();
    again([pat, { ...robin, signInSetup: { status: "done" } }]);
    expect(form.getByRole("status")).toHaveTextContent("Robin was added and can sign in now.");
  });

  it.each([
    ["unavailable", UNAVAILABLE],
    [
      "addressRefused",
      "Robin is in the Family, but the sign-in service refused their email address, so they may not be able to sign in. If the address is wrong, remove Robin and add them again with the right one.",
    ],
    [
      "keyRefused",
      "Robin is in the Family, but the sign-in service refused the app itself, so they may not be able to sign in yet. Tell whoever looks after the Family's app, then tap Set up sign-in to try again.",
    ],
  ])("says what went wrong (%s) beside the Member, and tries again", (reason, words) => {
    state.members = [pat, failed(reason)];
    show();
    const row = rowOf("Robin");
    expect(row).toHaveTextContent(words);
    fireEvent.click(within(row).getByRole("button", { name: "Set up sign-in" }));
    expect(state.calls).toEqual([["signInSetup:start", { memberId: "robin" }]]);
  });

  it("offers to set up a Member the app never tried it for, and says nothing is wrong", () => {
    state.members = [pat, robin];
    show();
    expect(within(rowOf("Robin")).getByRole("button", { name: "Set up sign-in" })).toBeInTheDocument();
    expect(rowOf("Robin")).not.toHaveTextContent("sign-in service");
  });

  it.each([
    ["whose sign-in is being set up", { ...robin, signInSetup: { status: "running" } }],
    ["whose sign-in is set up", { ...robin, signInSetup: { status: "done" } }],
    ["who signed in before the app set sign-ins up", { ...robin, signedIn: true }],
    ["who signed in though the set-up failed", { ...failed("unavailable"), signedIn: true }],
  ])("offers nothing for a Member %s", (_who, member) => {
    state.members = [pat, member];
    show();
    expect(screen.queryByRole("button", { name: "Set up sign-in" })).toBeNull();
    expect(rowOf("Robin")).not.toHaveTextContent("sign-in service");
  });

  it("says beside the Member how a try goes, in a line that a screen reader follows", () => {
    state.members = [pat, robin];
    const { rerender } = show();
    // There before the try, so a screen reader hears it change.
    const line = rowOf("Robin").querySelector("[aria-live=polite]")!;
    expect(line).toBeEmptyDOMElement();
    const now = (signInSetup: unknown) => {
      state.members = [pat, { ...robin, signInSetup }];
      rerender(<Family viewer={parent} />);
      expect(rowOf("Robin").querySelector("[aria-live=polite]")).toBe(line);
      return line;
    };
    expect(now({ status: "running" })).toHaveTextContent("Setting up their sign-in…");
    expect(now({ status: "failed", reason: "unavailable" })).toBeEmptyDOMElement();
    expect(now({ status: "done" })).toHaveTextContent("Their sign-in is set up.");
    // Nothing of it for one who has signed in.
    expect(rowOf("Pat").querySelector("[aria-live]")).toBeNull();
  });

  it("shows why a retry was refused", async () => {
    state.members = [pat, robin];
    state.failure = new ConvexError("Robin has signed in already");
    show();
    fireEvent.click(screen.getByRole("button", { name: "Set up sign-in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Robin has signed in already");
  });
});

describe("SignInSetupWarning", () => {
  const warn = () => render(<SignInSetupWarning />, { wrapper: MemoryRouter });

  it("names every Member whose sign-in is not set up, and leads to the Family page", () => {
    state.members = [pat, failed("unavailable"), { ...failed("keyRefused"), _id: "lee", name: "Lee" }];
    warn();
    expect(screen.getByRole("alert")).toHaveTextContent("The sign-in of Robin and Lee is not set up yet. See the Family page");
    const link = screen.getByRole("link", { name: "See the Family page" });
    expect(link).toHaveAttribute("href", "/family");
    // 44px tall. No preview shows the notice, so the phone layout check cannot see it.
    expect(link).toHaveClass("py-3.5");
  });

  it("shows nothing while all is well", () => {
    state.members = [pat, robin, { ...robin, _id: "lee", signInSetup: { status: "done" } }, { ...failed("unavailable"), signedIn: true }];
    warn();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
