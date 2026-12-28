import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { AREAS, type AccessLevel, type Area } from "../../convex/lib/accessRules";
import { IN_AREAS, offersAnywhere, offersIn, readsIn, WHO_ARE_YOU, type Role } from "../../convex/lib/agentTalk";

const state = vi.hoisted(() => ({ mine: undefined as unknown, address: undefined as unknown, lastUse: undefined as unknown, asked: [] as string[] }));
vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    state.asked.push(name);
    const answer = { "yourAgent:mine": state.mine, "yourAgent:address": state.address, "yourAgent:lastUse": state.lastUse }[name];
    if (answer instanceof Error) throw answer;
    return answer;
  },
}));

import { ASSISTANTS, READ_IN } from "../lib/assistants";
import { YourAgent } from "./YourAgent";

const dana = { _id: "dana" as Id<"members">, name: "Dana Marlowe", role: "parent" } as Doc<"members">;
const theo = { _id: "theo" as Id<"members">, name: "Theo Marlowe", role: "child" } as Doc<"members">;
const ADDRESS = "https://family.example.com/mcp";

// As convex/yourAgent.ts answers. yourAgent.test.ts checks that this is what the tools do.
function mine(role: Role, levels: Partial<Record<Area, AccessLevel>>, asksAgain: Area[] = []) {
  const areas = AREAS.map((area) => {
    const level = levels[area] ?? "off";
    return { area, level, asksAgain: asksAgain.includes(area), hasTools: IN_AREAS[area] !== undefined, reads: readsIn(area, level), say: offersIn(area, level, role) };
  });
  return { anywhere: offersAnywhere(Object.values(levels).some((level) => level !== "off"), role), areas };
}

function Where() {
  const { pathname, state } = useLocation();
  return <p>{`At ${pathname} with ${JSON.stringify(state)}`}</p>;
}
const page = (viewer: Doc<"members">) => (
  <MemoryRouter initialEntries={["/agent"]}>
    <Routes>
      <Route path="/agent" element={<YourAgent viewer={viewer} />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>
);
const show = (viewer: Doc<"members">) => render(page(viewer));
const said = () => document.body.textContent!.replace(/\s+/g, " ");
const headings = (level: number) => screen.queryAllByRole("heading", { level }).map((h) => h.textContent);
const sentences = (name: string) =>
  within(screen.getByRole("list", { name: `What to say: ${name}` }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

const setClipboard = (clipboard: unknown) => Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });

beforeEach(() => {
  state.address = ADDRESS;
  state.lastUse = null;
  state.asked = [];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setClipboard(undefined);
});

describe("what to say", () => {
  it("has the sentences that work at the level of each Area, and who is asked first", () => {
    state.mine = mine("parent", { food: "suggest", choresAndRewards: "see" });
    show(dana);
    expect(headings(3)).toEqual(["Chores and Rewards (See)", "Food (Suggest)", "Always"]);
    expect(sentences("Chores and Rewards")).toEqual(["“Which Chores are there to do?”", "“How many Points does each of the children have?”", "“Which Rewards are there, and what do they cost?”"]);
    expect(sentences("Food")).toEqual(["“What is on the Shopping List?”", "“Put milk and two lemons on the Shopping List.”A Parent is asked first", "“What is for dinner this week?”", "“Plan tacos for the next evening that has no dinner yet.”A Parent is asked first"]);
    expect(said()).toContain("Where “A Parent is asked first” stands, it waits under Proposals until you or another Parent says yes.");
  });

  it("shows the rest of an Area on request, and moves on to the first that came", async () => {
    state.mine = mine("parent", { food: "act" });
    show(dana);
    expect(sentences("Food")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Show 4 more: Food" }));
    expect(sentences("Food")).toEqual(IN_AREAS.food!.map(({ words, does }) => `“${words}”${does === "delete" ? "A Parent is asked first" : ""}`));
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
    await waitFor(() => expect(within(screen.getByRole("list", { name: "What to say: Food" })).getAllByRole("listitem")[4]).toHaveFocus());
  });

  it("does not hide a single one behind a button", () => {
    const five = mine("parent", { food: "act" });
    five.areas.find(({ area }) => area === "food")!.say.length = 5;
    state.mine = five;
    show(dana);
    expect(sentences("Food")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });

  it("says nothing of a Parent's yes where nothing waits for one", () => {
    state.mine = mine("parent", { food: "see" });
    show(dana);
    expect(said()).not.toMatch(/asked first|Proposals until/);
  });

  it("says who reads what it puts on the agenda", () => {
    state.mine = mine("child", { meetings: "act" });
    show(theo);
    expect(sentences("Meetings")).toEqual(["“Put the summer holiday on the agenda of the Family Meeting.”"]);
    expect(said()).toContain("Everyone in the Family can read what it puts there, Children too.");
  });

  it("says what it cannot do, and why", () => {
    state.mine = mine("parent", { meetings: "see", training: "act" }, ["food"]);
    show(dana);
    const list = screen.getByRole("heading", { name: "What it cannot do" }).parentElement!;
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "At See it can do nothing in Meetings.",
      "It is Off in Chores and Rewards.",
      "Its level in Food is from a time when no Agent could do anything there. So it counts as Off until a Parent sets it again.",
      "No assistant can do anything in Calendar, Tasks, Health, and Notes yet, whatever its Access.",
    ]);
  });

  it("follows the Access while the page is open", () => {
    state.mine = mine("parent", {});
    const { rerender } = show(dana);
    expect(said()).toContain("Your Agent can do nothing: it is Off in every Area.");
    expect(screen.queryAllByRole("list", { name: /^What to say/ })).toEqual([]);
    state.mine = mine("parent", { food: "see" });
    rerender(page({ ...dana }));
    expect(headings(3)).toEqual(["Food (See)", "Always"]);
  });

  it("says that it loads until the answer is there, and why nothing comes when it fails", () => {
    state.mine = undefined;
    show(dana);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(headings(2)).toEqual([]);
    cleanup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.mine = new Error("Server Error");
    show(dana);
    expect(headings(1)).toEqual(["Your Agent"]);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  });

  it.each(["Set its Access", "Go to Access"])("leads a Parent to the Access of their own Agent: %s", (name) => {
    state.mine = mine("parent", {});
    show(dana);
    fireEvent.click(screen.getByRole("link", { name }));
    expect(said()).toBe('At /access with {"agentOf":"dana"}');
  });
});

describe("the last use", () => {
  it("stands there when the app knows of one", () => {
    state.mine = mine("parent", { food: "see" });
    state.lastUse = new Date(2027, 0, 4, 14, 2).getTime();
    vi.useFakeTimers({ now: new Date(2027, 0, 4, 18) });
    try {
      show(dana);
    } finally {
      vi.useRealTimers();
    }
    expect(said()).toMatch(/An assistant last used ForteFamily as your Agent on Mon, Jan 4, 2:02\sPM\./);
  });

  it.each([null, undefined, new Error("Could not find public function")])("is left out without one, and the page stays: %s", (lastUse) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.mine = mine("parent", { food: "see" });
    state.lastUse = lastUse;
    show(dana);
    expect(said()).not.toContain("last used");
    expect(headings(3)).toEqual(["Food (See)", "Always"]);
  });
});

describe("how to connect one", () => {
  beforeEach(() => {
    state.mine = mine("parent", {});
  });
  const copy = () => screen.getByRole("button", { name: "Copy the address" });
  const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: "The address for an assistant" });

  it("copies the address and says so", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });
    show(dana);
    expect(address()).toHaveValue(ADDRESS);
    expect(address()).toHaveAttribute("readonly");
    fireEvent.click(copy());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied."));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(ADDRESS);
  });

  it.each([
    ["refuses", { writeText: async () => Promise.reject(new Error("NotAllowedError")) }],
    ["has no clipboard", undefined],
  ])("marks the address when the browser %s, so that a person can copy it", async (_, clipboard) => {
    setClipboard(clipboard);
    show(dana);
    fireEvent.click(copy());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("The address is marked: copy it yourself."));
    expect(address()).toHaveFocus();
    expect([address().selectionStart, address().selectionEnd]).toEqual([0, ADDRESS.length]);
  });

  it("copies nothing before the address is there", () => {
    state.address = undefined;
    const { rerender } = show(dana);
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
    state.address = ADDRESS;
    rerender(page({ ...dana }));
    expect(copy()).toBeEnabled();
  });

  it("has steps that name no menu, and the names of the menus of each assistant with their date", () => {
    show(dana);
    expect(said()).toContain(`Start a new conversation and ask: “${WHO_ARE_YOU.words}”`);
    expect(said()).toContain("After each change under Access, start a new conversation.");
    const opened = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: `Show: Steps for ${name}` }));
      return screen.getByRole("heading", { name: `Steps for ${name}` }).closest(".fold")!.textContent!;
    };
    expect(opened("Claude")).toContain(`Somebody has connected Claude to ForteFamily, and it works. These steps are from the help page of Anthropic in ${READ_IN}, and nobody has gone through them as they stand here. If your menus have other names, go by the steps above.`);
    for (const [name, maker] of [["ChatGPT", "OpenAI"], ["Gemini", "Google"]]) expect(opened(name)).toContain(`Nobody has tried ${name} with ForteFamily yet. These steps are from the help page of ${maker} in ${READ_IN}. If your menus`);
    const help = screen.getByRole("link", { name: "Help page of Google for Gemini" });
    expect(help).toHaveAttribute("rel", "noopener noreferrer");
    // One at a time, so the page of a phone stays short.
    expect(screen.queryByRole("link", { name: /Help page of OpenAI/ })).toBeNull();
  });

  // Else somebody copies the address on a phone, where it is of no use.
  it("sends to a computer first, with this page, before the address", () => {
    show(dana);
    const part = screen.getByRole("heading", { name: "Connect an assistant" }).parentElement!;
    const first = within(part).getByText("Do this on a computer: open this page there, and the assistant in the browser. Many assistants cannot add a connection on a phone.");
    expect(first.compareDocumentPosition(address())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("says before the steps of each assistant who can use them", () => {
    show(dana);
    for (const { name, needs, steps } of ASSISTANTS) {
      fireEvent.click(screen.getByRole("button", { name: `Show: Steps for ${name}` }));
      const text = said();
      expect([name, text.indexOf(needs) > 0, text.indexOf(needs) < text.indexOf(steps[0])]).toEqual([name, true, true]);
    }
  });

  it("says what to do when it does not work, and when a limit of the day is over", () => {
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 4, 18) });
    try {
      show(dana);
      fireEvent.click(screen.getByRole("button", { name: "Show: When it does not work" }));
    } finally {
      vi.useRealTimers();
    }
    const list = screen.getByRole("list", { name: "What the assistant says, and what to do" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(list).toHaveTextContent("Remove ForteFamily in the assistant and add it again.");
    const midnight = new Date(Date.UTC(2027, 0, 5)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    expect(list.textContent).toContain(`it goes on at ${midnight}.`);
  });

  it("says so where no assistant can connect, with no steps that lead nowhere", () => {
    state.address = null;
    show(dana);
    expect(said()).toContain("No assistant can connect to this copy of ForteFamily, because that is not set up.");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Steps for/ })).toBeNull();
    expect(headings(2)).toContain("How to stop it");
  });

  it("keeps the rest of the page when the address fails, and asks again", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.address = new Error("Server Error");
    show(dana);
    expect(screen.getByRole("alert")).toHaveTextContent("The address could not load.");
    expect(headings(2)).toEqual(["What you can say to it", "What it cannot do", "Connect an assistant", "What leaves the Family", "How to stop it"]);
    state.address = ADDRESS;
    act(() => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    expect(address()).toHaveValue(ADDRESS);
  });
});

describe("what leaves the Family, and how it stops", () => {
  it("names the Areas that it can read now, and no other", () => {
    state.mine = mine("parent", { food: "see", meetings: "act", training: "suggest", notes: "act" });
    show(dana);
    expect(said()).toContain("What your Agent reads here goes to the company that makes the assistant.");
    expect(said()).toContain("It can also read what is in Food and Training, from everyone in the Family.");
    cleanup();
    state.mine = mine("parent", {});
    show(dana);
    expect(said()).toContain("Now it can read your name, whether you are a Parent or a Child, and that it is Off in every Area.");
  });

  it("promises no more than the app can do", () => {
    state.mine = mine("parent", { food: "see" });
    show(dana);
    // convex/mcpDoor.test.ts has what an Agent that is Off hears.
    expect(said()).toContain("Set your Agent to Off in every Area under Access. From then on it changes nothing here, and reads no more than your name, whether you are a Parent or a Child, and that it is Off. That holds for each assistant you use.");
    expect(said()).toContain("To stop one assistant only, remove ForteFamily in the settings of that assistant. ForteFamily cannot tell how long its sign-in holds after that. To be sure, your Agent has to be Off.");
    expect(said()).toContain("When you sign out here, an assistant can still go on: ForteFamily cannot sign it out.");
  });
});

describe("for a Child", () => {
  it("is short while the Agent is Off, asks for nothing, and sends them to a Parent", () => {
    state.mine = mine("child", {});
    show(theo);
    expect(headings(2)).toEqual(["What you can say to it"]);
    expect(said()).toBe(
      "Your AgentAn Agent is an AI assistant, such as ChatGPT or Claude, that is connected to ForteFamily. Yours acts here for you, and only as far as a Parent lets it.The app of an assistant has a lowest age, and some are for adults only. Ask a Parent about it.What you can say to itYour Agent can do nothing: it is Off in every Area.",
    );
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(state.asked).not.toContain("yourAgent:address");
  });

  it("has their own sentences and how it stops, and neither an address nor a way to Access", () => {
    state.mine = mine("child", { choresAndRewards: "act" });
    show(theo);
    expect(sentences("Chores and Rewards")).toContain("“I did my Chore. Mark it done.”");
    expect(said()).toContain("it waits under Proposals until a Parent says yes.");
    expect(said()).toContain("A Parent can set your Agent to Off in every Area.");
    expect(headings(2)).toEqual(["What you can say to it", "What it cannot do", "What leaves the Family", "How to stop it"]);
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(state.asked).not.toContain("yourAgent:address");
  });
});
