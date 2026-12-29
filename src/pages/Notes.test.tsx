// The pages of the Notes: what each Member finds on them, that no typed word is lost
// without a word of it, and that nothing of a Note is left elsewhere. All made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_NOTE_TEXT } from "../../convex/lib/noteRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { elsewhere, holdLine, kept, note, refresh, startNotes } from "../test/notesBackend";
import { dana, kim, mia, theo } from "../test/taskBackend";
import { YOURS } from "./openNote";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/notesBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("link", { name })));
const field = (name: "Title" | "Text") => screen.getByRole("textbox", { name }) as HTMLInputElement;
const type = (name: "Title" | "Text", value: string) => fireEvent.change(field(name), { target: { value } });
const seenBy = () => screen.getByRole("combobox", { name: "Who sees it" }) as HTMLSelectElement;
const choose = (value: string) => fireEvent.change(seenBy(), { target: { value } });
const save = () => act(async () => void fireEvent.submit(screen.getByRole("form")));
const find = (value: string) => fireEvent.change(screen.getByRole("searchbox", { name: "Find a Note" }), { target: { value } });
const rows = (list: string) => {
  const there = screen.queryByRole("list", { name: list });
  return there ? within(there).getAllByRole("link").map((row) => row.textContent!.replace("›", "")) : [];
};
const calls = (name: string) => kept.calls.filter(([called]) => called === `notes:${name}`).map(([, args]) => args);
const statuses = () => screen.queryAllByRole("status").map((status) => status.textContent);
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const page = () => document.querySelector("main")!.textContent!;
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

function show(at = "/notes", viewer = dana) {
  kept.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

const sizes = () => note("sizes", "Sizes", { text: "Shoes:\nTheo 36\nMia 31\n\n1. Coats run small", ownerId: "kim" });
const family = () => [
  sizes(),
  note("bus", "Bus to town", { text: "Line 250" }),
  note("leak", "Leak", { shownTo: "parents", ownerId: "kim" }),
  note("gifts", "Gifts for Mia", { shownTo: "owner" }),
  note("kims", "Kim's own", { shownTo: "owner", ownerId: "kim" }),
  note("books", "Books", { shownTo: "owner", ownerId: "theo", text: "The one with the fox" }),
  note("wish", "Mia's wish", { shownTo: "owner", ownerId: "mia" }),
];
const PRIVATE = "Show: Not for everyone";

let logged: ReturnType<typeof vi.spyOn>;
let answer: boolean;
let asked: string[];
beforeEach(() => {
  // Noon on this device: two hours before is the same day.
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  [answer, asked] = [true, []];
  vi.spyOn(window, "confirm").mockImplementation((question) => {
    asked.push(question!);
    return answer;
  });
  signOut.mockReset();
  startNotes(family());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the list", () => {
  it("shows what is for everyone by title, with who wrote it, and says of the rest only where it is", () => {
    show();
    expect(rows("For everyone")).toEqual(["Bus to town", "Sizes By Kim Marlowe"]);
    expect(page()).not.toMatch(/Leak|Gifts|Kim's|Books|wish|\d/);
    expect(button(PRIVATE)).toHaveAttribute("aria-expanded", "false");
  });

  it("looks the same to everyone beside it, whether the closed part has any or none", () => {
    show();
    const full = page();
    cleanup();
    startNotes(family().filter(({ shownTo }) => shownTo === "everyone"));
    show();
    expect(page()).toBe(full);
  });

  it.each([
    [dana, { "The Parents": ["Leak By Kim Marlowe"], "Only you": ["Gifts for Mia"], "Mia Marlowe and the Parents": ["Mia's wish By Mia Marlowe"], "Theo Marlowe and the Parents": ["Books By Theo Marlowe"] }],
    [theo, { "Only you and your Parents": ["Books"] }],
  ])("opens the rest for $name by who sees it, and closes it again for the next visit", async (viewer, groups) => {
    show("/notes", viewer);
    await press(PRIVATE);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(Object.keys(groups));
    for (const [name, titles] of Object.entries(groups)) expect(rows(name)).toEqual(titles);
    await follow(/Bus to town/);
    await follow(/Back to.*Notes/);
    expect(button(PRIVATE)).toHaveAttribute("aria-expanded", "false");
  });

  it("is a page also for a Family without any, which says what belongs here and begins one", async () => {
    startNotes([]);
    show();
    expect(page()).toMatch(/A Note keeps what somebody will look up again/);
    expect(page()).toMatch(/is a Task, and what a doctor said belongs in Health/);
    await press("Sizes");
    expect(field("Title").value).toBe("Sizes");
    // Nothing is typed yet, so nothing is lost by going.
    expect(leaves()).toBe(true);
    await press("Cancel");
    expect(asked).toEqual([]);
    expect(document.activeElement).toBe(button("New Note"));
    await press(PRIVATE);
    expect(page()).toMatch(/None yet\. Whoever writes a Note chooses who sees it\./);
  });

  it("offers no beginning and no button to whoever only looks", () => {
    startNotes([]);
    kept.level = "see";
    show("/notes", theo);
    expect(page()).toMatch(/A Note keeps/);
    for (const name of ["New Note", "Sizes", "For the sitter"]) expect(has(name)).toBe(false);
  });

  const forAll = (count: number) => Array.from({ length: count }, (_, i) => note(`all${i}`, `Shelf ${i}`));

  it("has a search from the eighth Note for everyone on, over the titles and the words", async () => {
    startNotes([...family(), ...forAll(4), note("filter", "Filter", { text: "It is under the bus sign" })]);
    show();
    expect(screen.queryByRole("searchbox")).toBeNull();
    kept.notes = [...kept.notes, note("wifi", "Wi-Fi", { text: "Upstairs" })];
    refresh();
    find("bus");
    expect(rows("For everyone")).toEqual(["Bus to town", "Filter In the text"]);
    expect(statuses()).toContain("2 Notes found. Look under “Not for everyone” too.");
    // The same words when the closed part has a hit and when it has none.
    for (const word of ["fox", "zebra"]) {
      find(word);
      expect(statuses()).toContain("No Note for everyone found. Look under “Not for everyone” too.");
    }
    find("fox");
    await press(PRIVATE);
    expect(rows("Theo Marlowe and the Parents")).toEqual(["Books By Theo Marlowe · In the text"]);
    find("zebra");
    expect(page()).toMatch(/No Note here found\./);
  });

  it("does not tell by a search field that the closed part has many, and has one inside of it", async () => {
    const few = [sizes(), note("bus", "Bus to town", { text: "Line 250" })];
    startNotes(few);
    show();
    const without = page();
    cleanup();
    startNotes([...few, ...Array.from({ length: 8 }, (_, i) => note(`own${i}`, `Gift ${i}`, { shownTo: "owner", text: i === 3 ? "a kite" : "" }))]);
    show();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(page()).toBe(without);
    await press(PRIVATE);
    find("kite");
    expect(rows("Only you")).toEqual(["Gift 3 In the text"]);
    // The rows above the field stay where they are while somebody types.
    expect(rows("For everyone")).toEqual(["Bus to town", "Sizes By Kim Marlowe"]);
    await press("Hide: Not for everyone");
    expect(page()).toBe(without);
  });

  it("keeps to the closed part what somebody looks for in it, also when another field comes", async () => {
    startNotes([...forAll(7), ...Array.from({ length: 8 }, (_, i) => note(`own${i}`, `Gift ${i}`, { shownTo: "owner" }))]);
    show();
    await press(PRIVATE);
    find("Gift 3");
    await press("Hide: Not for everyone");
    kept.notes = [...kept.notes, note("eighth", "Eighth", { ownerId: "kim" })];
    refresh();
    expect((screen.getByRole("searchbox", { name: "Find a Note" }) as HTMLInputElement).value).toBe("");
    expect(rows("For everyone")).toHaveLength(8);
    // Nor does what is looked for in both go into the closed part alone.
    find("Eighth");
    kept.notes = kept.notes.filter(({ _id }) => _id !== "eighth");
    refresh();
    await press(PRIVATE);
    expect((screen.getByRole("searchbox", { name: "Find a Note" }) as HTMLInputElement).value).toBe("Gift 3");
    expect(rows("Only you")).toEqual(["Gift 3"]);
  });

  it("does not say that no Note has a word which it does not look for", () => {
    startNotes([...forAll(8), note("heater", "Heater", { text: "Model 4711" })]);
    show();
    find("4711");
    expect(statuses()).toContain("No Note for everyone found. Look under “Not for everyone” too.");
    expect(page()).toMatch(/It does not find a number in a text, or a word far down in a long one\./);
  });

  it("stays quick and whole with three hundred", () => {
    startNotes(Array.from({ length: 300 }, (_, i) => note(`n${i}`, `Note ${String(i).padStart(3, "0")}`, { ownerId: ["dana", "kim", "theo"][i % 3], text: "word ".repeat(150) })));
    show();
    expect(rows("For everyone")).toHaveLength(300);
    find("Note 299");
    expect(rows("For everyone")).toEqual(["Note 299 By Theo Marlowe"]);
  });

  it("loads, and says so when it cannot", () => {
    kept.answers["notes:list"] = "loading";
    show();
    expect(statuses()).toContain("Loading…");
    // What is not known is not said to be nothing.
    expect(page()).not.toMatch(/Nothing yet|Not for everyone/);
    cleanup();
    kept.answers["notes:list"] = new ConvexError("No Access to Notes");
    show();
    expect(alerts()).toEqual(["No Access to Notes"]);
  });
});

describe("one Note", () => {
  it("shows each line of the text, who sees it, who wrote it and who changed it", () => {
    show("/notes/sizes");
    expect(heading()).toBe("Sizes");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Shoes:"]);
    expect(document.querySelector(".event-text")!.textContent).toBe("Theo 36\nMia 31\n\n1. Coats run small");
    expect(page()).toMatch(/Seen by: Everyone/);
    expect(page()).toMatch(/By Kim Marlowe · Changed 2 h ago by Kim Marlowe/);
    elsewhere("sizes", { changedBy: "dana" });
    expect(page()).toMatch(/Changed just now by you/);
  });

  it("has a text that looks like something else as text", () => {
    startNotes([note("odd", "<b>Odd</b>", { text: "<img src=x onerror=alert(1)>\nhttps://example.com/a and [b](javascript:alert(1))\n**not bold**" })]);
    show("/notes/odd");
    expect(heading()).toBe("<b>Odd</b>");
    expect(page()).toMatch(/<img src=x onerror=alert\(1\)>/);
    expect(document.querySelector("main img, main script, main strong")).toBeNull();
    expect(screen.queryAllByRole("link").filter((link) => /example|javascript/.test(link.getAttribute("href")!))).toEqual([]);
  });

  it.each([["leak"], ["gifts"], ["wish"], ["never"]])("is the same refusal for a Child whether it is hidden or never was: %s", (id) => {
    show(`/notes/${id}`, theo);
    expect([heading(), alerts()]).toEqual(["Note", ["There is no such Note, or you may not open it"]]);
    expect(page()).not.toMatch(/Leak|Gifts|wish/);
    for (const name of ["Change", "Delete"]) expect(has(name)).toBe(false);
  });

  it("of somebody else is only read by a Child", () => {
    show("/notes/sizes", theo);
    expect(page()).toMatch(/Only its Owner and the Parents change this Note\./);
    for (const name of ["Change", "Delete"]) expect(has(name)).toBe(false);
  });

  it("leaves nothing of itself outside of its page", async () => {
    const router = show("/notes/books", theo);
    expect(heading()).toBe("Books");
    const left = () => leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls);
    expect(left()).not.toMatch(/fox|Books/);
    kept.failure = new Error("Server Error of Books");
    await press("Delete");
    expect(statuses()).toContain("Something went wrong. Try again.");
    expect(left()).not.toMatch(/fox|Books/);
  });
});

describe("Delete", () => {
  it("is one press, says what it means before, and is undone from the list", async () => {
    const router = show("/notes/bus");
    expect(page()).toMatch(/After you delete it you can undo that for 10 minutes\. Then it is gone, except from the Backups of the last 30 nights\./);
    await press("Delete");
    expect(asked).toEqual([]);
    expect(router.state.location.pathname).toBe("/notes");
    expect(statuses()).toContain("Deleted. You can undo it here for 10 minutes.");
    expect(rows("For everyone")).toEqual(["Sizes By Kim Marlowe"]);
    expect(page()).toMatch(/You deleted “Bus to town”\./);
    await press("Undo: bring “Bus to town” back");
    expect(statuses()).toContain("“Bus to town” is back.");
    expect(rows("For everyone")).toEqual(["Bus to town", "Sizes By Kim Marlowe"]);
    expect(has(/Undo/)).toBe(false);
  });

  it("does not say on the list which one it was when it was not for everyone", async () => {
    show("/notes/gifts");
    await press("Delete");
    expect(page()).toMatch(/You deleted a Note\./);
    expect(page()).not.toMatch(/Gifts/);
    await press("Undo: bring the Note back");
    expect(statuses()).toContain("The Note is back.");
    expect(page()).not.toMatch(/Gifts/);
  });

  it("is still there to undo after the page was loaded again, and says when it is too late", async () => {
    show("/notes/bus");
    await press("Delete");
    cleanup();
    show();
    expect(has(/Undo: bring “Bus to town” back/)).toBe(true);
    const go = holdLine(true);
    await press(/Undo/);
    expect(button(/Undo/).textContent).toBe("Bringing it back…");
    expect(statuses().join()).toMatch(/No connection/);
    kept.failure = new ConvexError("This can no longer be brought back");
    await go();
    expect(statuses()).toContain("This can no longer be brought back");
  });

  it("without a connection says that it is not done, and sends one press once", async () => {
    show("/notes/bus");
    const go = holdLine(true);
    const [first, second] = [button("Delete"), button("Delete")];
    await act(async () => {
      fireEvent.click(first);
      fireEvent.click(second);
    });
    expect(statuses()).toEqual(expect.arrayContaining(["Deleting…", expect.stringMatching(/No connection/)]));
    await go();
    expect(calls("remove")).toHaveLength(1);
    expect(heading()).toBe("Notes");
  });

  it("takes nobody away from the page that they went to before the answer came", async () => {
    show("/notes/bus");
    const go = holdLine();
    await press("Delete");
    await follow("Back to Notes");
    await follow(/^Sizes/);
    await go();
    expect(heading()).toBe("Sizes");
    await follow("Back to Notes");
    expect(has("Undo: bring “Bus to town” back")).toBe(true);
  });

  it("is undone by one press, also of two", async () => {
    show("/notes/bus");
    await press("Delete");
    const go = holdLine();
    const undo = button("Undo: bring “Bus to town” back");
    await act(async () => void fireEvent.click(undo));
    await act(async () => void fireEvent.click(undo));
    expect(undo).toHaveTextContent("Bringing it back…");
    await go();
    expect(calls("bringBack")).toHaveLength(1);
    expect(statuses()).toContain("“Bus to town” is back.");
  });

  it("of a Note that changed since is refused, and shows it as it is now", async () => {
    show("/notes/bus");
    const go = holdLine();
    await press("Delete");
    elsewhere("bus", { text: "Line 113" });
    await go();
    expect(statuses()).toContain("This Note changed since. Look at it again");
    expect(page()).toMatch(/Line 113/);
  });

  it("is a question to a Parent from whoever may only suggest", async () => {
    kept.level = "suggest";
    show("/notes/books", theo);
    answer = false;
    await press("Ask a Parent to delete it");
    expect([asked, calls("remove")]).toEqual([["Ask a Parent to delete this Note?"], []]);
    answer = true;
    await press("Ask a Parent to delete it");
    expect(statuses()).toContain("Sent to a Parent as a Proposal.");
    expect(heading()).toBe("Books");
  });
});

describe("the form", () => {
  it("adds a Note as it was typed, and shows it", async () => {
    const router = show();
    await press("New Note");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    type("Title", "  Filter ");
    type("Text", "Every 90 days\n\n  12 x 24");
    expect(leaves()).toBe(false);
    await save();
    expect(calls("add")).toEqual([{ title: "Filter", text: "Every 90 days\n\n  12 x 24", shownTo: "everyone", key: expect.any(String) }]);
    expect(router.state.location.pathname).toBe("/notes/note1");
    expect(heading()).toBe("Filter");
    expect(statuses()).toContain("Added.");
    expect(leaves()).toBe(true);
  });

  it.each([
    [dana, ["Everyone", "The Parents", "Only me"], { everyone: "Kim Marlowe, Theo Marlowe, and Mia Marlowe can read it. So can whoever joins the Family later.", parents: "Kim Marlowe can read it, and nobody else.", owner: "Nobody but you can read it." }],
    [theo, ["Everyone", "Only me and my Parents"], { everyone: "Dana Marlowe, Kim Marlowe, and Mia Marlowe can read it. So can whoever joins the Family later.", owner: "Dana Marlowe and Kim Marlowe can read it, and nobody else." }],
  ])("says to $name by name who reads it, before a word is written", async (viewer, choices, says) => {
    show("/notes", viewer);
    await press("New Note");
    expect(within(seenBy()).getAllByRole("option").map((option) => option.textContent)).toEqual(choices);
    for (const [value, words] of Object.entries(says)) {
      choose(value);
      expect(seenBy()).toHaveAccessibleDescription(words);
    }
    const isTold = "Your Parents can read every Note that you write, whatever you choose below.";
    expect(page().includes(isTold)).toBe(viewer === theo);
  });

  it("says always what is not for here, and warns of a password without stopping anyone", async () => {
    show();
    await press("New Note");
    expect(field("Text")).toHaveAccessibleDescription(/^Not for passwords or door codes\. Whoever sees this Note can read them, and they stay in the Backups for up to 30 nights\./);
    const WARNS = "This looks like a password or a code. Keep it in a password manager, and write here where it is.";
    type("Title", "Garage");
    type("Text", "It is at the back");
    expect(statuses()).not.toContain(WARNS);
    type("Text", "The code is 4821");
    expect(statuses()).toContain(WARNS);
    await save();
    expect(calls("add")).toHaveLength(1);
    expect(heading()).toBe("Garage");
  });

  // A phone's keyboard has that key, and who sees the Note stands further down.
  it("goes from the title to the text with Enter, and does not add the Note by it", async () => {
    show();
    await press("New Note");
    type("Title", "A kite for Mia");
    field("Title").focus();
    // While somebody puts a letter together, the key belongs to the keyboard.
    expect(fireEvent.keyDown(field("Title"), { key: "Enter", isComposing: true })).toBe(true);
    expect(document.activeElement).toBe(field("Title"));
    // False: the browser is kept from sending the form.
    expect(fireEvent.keyDown(field("Title"), { key: "Enter" })).toBe(false);
    expect(document.activeElement).toBe(field("Text"));
    expect(calls("add")).toEqual([]);
  });

  it("keeps what is typed for a new Note in sight when the list fails", async () => {
    show("/notes", theo);
    await press("New Note");
    type("Text", "The lighthouse");
    kept.level = "off";
    refresh();
    expect(field("Text").value).toBe("The lighthouse");
    answer = true;
    await press("Cancel");
    expect(alerts()).toEqual(["No Access to Notes"]);
  });

  it("counts a long text, cuts nothing off, and says what is too long before it is sent", async () => {
    show();
    await press("New Note");
    type("Title", "Long");
    type("Text", "x".repeat(MAX_NOTE_TEXT - 1_000));
    expect(page()).not.toMatch(/of 8,000/);
    type("Text", "x".repeat(MAX_NOTE_TEXT + 100));
    expect(field("Text")).toHaveAccessibleDescription(/8,100 of 8,000 characters\.$/);
    await save();
    expect(alerts()).toEqual(["A Note's text is at most 8000 characters"]);
    expect(field("Text").value).toHaveLength(MAX_NOTE_TEXT + 100);
    expect(calls("add")).toEqual([]);
  });

  it("waits for a Member who looks at another page or signs out, and leaves no word elsewhere", async () => {
    const router = show();
    await press("New Note");
    type("Title", "Gran's stew");
    choose("owner");
    await act(() => router.navigate("/notes/bus"));
    // One form at a time.
    expect(has("Change")).toBe(false);
    expect(screen.getByRole("link", { name: "Go back to it" })).toHaveAttribute("href", "/notes");
    expect(leaves()).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/What you wrote about a Note is not saved\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/stew/);
    await press("Go back to it");
    expect([field("Title").value, seenBy().value]).toEqual(["Gran's stew", "owner"]);
    expect(statuses()).toContain("You wrote this and did not save it yet.");
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/stew/);
    answer = false;
    await press("Cancel");
    expect(field("Title").value).toBe("Gran's stew");
    answer = true;
    await press("Cancel");
    expect(heading()).toBe("Notes");
  });

  it("keeps the words while there is no connection, and saves them once there is one", async () => {
    show();
    await press("New Note");
    type("Title", "Stew");
    const go = holdLine(true);
    await save();
    expect(statuses().join()).toMatch(/No connection\. This is saved as soon as there is one/);
    expect(button("Saving…")).toBeInTheDocument();
    expect(field("Title")).toHaveAttribute("readonly");
    expect(leaves()).toBe(false);
    // Whoever presses once more meanwhile sends nothing twice.
    await save();
    await go();
    expect(calls("add")).toHaveLength(1);
    expect(heading()).toBe("Stew");
  });

  it("makes one Note of one press whose answer got lost, and keeps what is typed after it", async () => {
    show();
    await press("New Note");
    type("Title", "Stew");
    kept.losesAnswer = true;
    await save();
    expect(alerts()).toEqual(["Something went wrong. Try again."]);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Stew/);
    // Other words with the same press are not said to be added.
    type("Text", "with leeks");
    await save();
    expect(alerts()).toEqual(["This Note was added before, and was changed or deleted since. Look at your Notes before you add it again"]);
    expect(field("Text").value).toBe("with leeks");
    // Whoever looked, and presses again, wants it.
    await save();
    expect(heading()).toBe("Stew");
    expect(kept.notes.filter(({ title }) => title === "Stew").map(({ text }) => text)).toEqual(["", "with leeks"]);
  });

  it("sends the same press again as the same", async () => {
    show();
    await press("New Note");
    type("Title", "Stew");
    kept.losesAnswer = true;
    await save();
    await save();
    expect(heading()).toBe("Stew");
    expect(kept.notes.filter(({ title }) => title === "Stew")).toHaveLength(1);
  });

  it("changes a Note, and keeps who sees it unless somebody chose", async () => {
    show("/notes/leak");
    await press("Change");
    // Only its Owner says who sees a Parent's Note.
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(page()).toMatch(/Kim Marlowe can read it, and nobody else\./);
    type("Text", "Under the sink");
    await save();
    expect(calls("change")).toEqual([{ noteId: "leak", version: 1, title: "Leak", text: "Under the sink", shownTo: "parents" }]);
    expect(statuses()).toContain("Saved.");
    expect(asked).toEqual([]);
  });

  it("asks by name before others see a Note, and waits for the names", async () => {
    kept.answers["members:list"] = "loading";
    show("/notes/gifts");
    await press("Change");
    expect(button("Save")).toBeInTheDocument();
    choose("everyone");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    expect(page()).toMatch(/Loading who can read it…/);
    await save();
    expect(calls("change")).toEqual([]);
    kept.answers = {};
    refresh();
    answer = false;
    await save();
    expect(asked).toEqual(["Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Note. Go on?"]);
    expect(calls("change")).toEqual([]);
    answer = true;
    await save();
    expect(calls("change")).toHaveLength(1);
    // And fewer.
    await press("Change");
    choose("parents");
    await save();
    expect(asked.at(-1)).toBe("Theo Marlowe and Mia Marlowe will no longer see this Note. Go on?");
  });

  it.each([["/notes", "New Note"], ["/notes/gifts", "Change"]])("keeps what is typed when the names of who can read it fail: %s", async (at, opener) => {
    const router = show(at);
    await press(opener);
    type("Title", "A kite for Mia");
    type("Text", "The red one");
    kept.answers["members:list"] = new Error("Server Error");
    refresh();
    expect([field("Title").value, field("Text").value]).toEqual(["A kite for Mia", "The red one"]);
    expect(alerts()).toEqual(["Who can read it could not load."]);
    expect(seenBy()).toHaveAccessibleDescription("Who can read it could not load.");
    // The words themselves can be saved, as whom it is shown to is not another choice.
    await save();
    expect(calls(opener === "Change" ? "change" : "add")).toEqual([expect.objectContaining({ title: "A kite for Mia", text: "The red one" })]);
    expect(router.state.location.pathname).toMatch(/^\/notes\/(note1|gifts)$/);
  });

  it("shows a Note to nobody new while the names fail, and says so", async () => {
    kept.answers["members:list"] = new Error("Server Error");
    show("/notes/gifts");
    await press("Change");
    type("Text", "The red one");
    choose("everyone");
    await save();
    expect([calls("change"), asked]).toEqual([[], []]);
    expect(button("Save")).toBeInTheDocument();
    expect(alerts().join()).toMatch(/So you cannot change who sees this Note now\. What you wrote is still here\. Try again in a moment\./);
    kept.answers = {};
    refresh();
    await save();
    expect(asked).toEqual(["Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Note. Go on?"]);
    expect(calls("change")).toEqual([expect.objectContaining({ text: "The red one", shownTo: "everyone" })]);
  });

  it("is saved by the second press when the answer to the first got lost", async () => {
    show("/notes/bus");
    await press("Change");
    type("Text", "Line 113");
    kept.losesAnswer = true;
    await save();
    expect(field("Text").value).toBe("Line 113");
    await save();
    expect(heading()).toBe("Bus to town");
    expect(statuses()).toContain("Saved.");
    expect(kept.notes.find(({ _id }) => _id === "bus")).toMatchObject({ text: "Line 113", version: 2 });
  });

  it.each([["/notes", "New Note"], ["/notes/books", "Change"]])("keeps the words when a Parent lowers the Access while it is on its way: %s", async (at, opener) => {
    show(at, theo);
    await press(opener);
    type("Title", "Lighthouse");
    const go = holdLine();
    await save();
    kept.level = "see";
    await go();
    expect(alerts()).toEqual(["Access to Notes is See: no changes"]);
    expect(field("Title").value).toBe("Lighthouse");
    expect(kept.notes.some(({ title }) => title === "Lighthouse")).toBe(false);
  });

  it("asks before a Parent shows a Child's Note to others, and the Child stays its reader", async () => {
    show("/notes/books");
    await press("Change");
    expect(within(seenBy()).getAllByRole("option").map((option) => option.textContent)).toEqual(["Everyone", "Theo Marlowe and the Parents"]);
    expect(seenBy()).toHaveAccessibleDescription("Kim Marlowe and Theo Marlowe can read it, and nobody else.");
    choose("everyone");
    await save();
    expect(asked).toEqual(["Mia Marlowe will see this Note. Go on?"]);
  });

  it("is refused once the Note changed, and loads it with both texts", async () => {
    show("/notes/sizes", kim);
    await press("Change");
    type("Text", "Theo 37");
    elsewhere("sizes", { text: "Theo 38", title: "Shoes", changedBy: "dana" });
    expect(alerts()[0]).toMatch(/This Note was changed while you were editing it\. Your changes are not saved\. .*What you wrote in the text stays, under theirs/);
    expect(within(screen.getByRole("group", { name: "The Note as it is now" })).getAllByRole("definition").map((d) => d.textContent)).toEqual(["Shoes", "Theo 38"]);
    await press("Load the current version");
    expect(field("Title").value).toBe("Shoes");
    expect(field("Text").value).toBe(`Theo 38\n\n${YOURS}\nTheo 37`);
    expect(leaves()).toBe(false);
    await save();
    expect(calls("change").at(-1)).toMatchObject({ version: 2, title: "Shoes" });
  });

  it("asks when others see the Note since the form began, also when nobody chose that here", async () => {
    startNotes([note("books", "Books", { shownTo: "owner", ownerId: "theo" })]);
    show("/notes/books", theo);
    await press("Change");
    type("Text", "about Mia");
    elsewhere("books", { shownTo: "everyone", changedBy: "dana" });
    expect(within(screen.getByRole("group", { name: "The Note as it is now" })).getByRole("definition").textContent).toBe("Everyone");
    await press("Load the current version");
    expect([field("Text").value, seenBy().value]).toEqual(["about Mia", "everyone"]);
    answer = false;
    await save();
    expect(asked).toEqual(["Mia Marlowe will see this Note. Go on?"]);
    expect(calls("change")).toEqual([]);
  });

  it("does not show a Note to everyone again that was kept back since the form began", async () => {
    show("/notes/bus");
    await press("Change");
    type("Text", "Line 113");
    elsewhere("bus", { shownTo: "owner", changedBy: "dana" });
    await press("Load the current version");
    expect([field("Text").value, seenBy().value]).toEqual(["Line 113", "owner"]);
    await save();
    expect(calls("change")).toEqual([expect.objectContaining({ version: 2, text: "Line 113", shownTo: "owner" })]);
  });

  it("keeps what is typed when the Note is gone, and makes a new one of it", async () => {
    show("/notes/bus");
    await press("Change");
    type("Text", "Line 113");
    elsewhere("bus", null);
    expect(alerts()[0]).toMatch(/You can no longer open this Note\./);
    expect(has("Save")).toBe(false);
    await press("Make it a new Note");
    await save();
    expect(calls("add")).toEqual([expect.objectContaining({ title: "Bus to town", text: "Line 113", shownTo: "everyone" })]);
    expect(heading()).toBe("Bus to town");
  });

  it("is a question to a Parent from whoever may only suggest, who is told what a no does", async () => {
    kept.level = "suggest";
    show("/notes", mia);
    await press("New Note");
    type("Title", "Cards");
    expect(page()).toMatch(/A Parent reads it first\. .* after a no what you wrote here is deleted\./);
    await press("Send to a Parent");
    expect(heading()).toBe("Notes");
    expect(statuses()).toContain("Sent to a Parent as a Proposal.");
  });

  it("is that question for a change too", async () => {
    kept.level = "suggest";
    show("/notes/books", theo);
    await press("Change");
    type("Text", "The one with the owl");
    expect(page()).toMatch(/A Parent reads it first\. .* after a no what you wrote here is deleted\./);
    await press("Send to a Parent");
    expect(statuses()).toContain("Sent to a Parent as a Proposal.");
    // Nothing changed yet.
    expect(page()).toMatch(/The one with the fox/);
  });
});
