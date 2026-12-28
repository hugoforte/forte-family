import { PRETEND_CALENDARS } from "./connectors/pretendCalendar";
import type { CalendarColor } from "./lib/calendarRules";
import type { PastItem } from "./lib/familyMeeting";
import type { LineFields } from "./lib/familyMeetingRules";
import type { Slot } from "./lib/mealRules";
import { EVERY_DAY, type MedicationFields } from "./lib/medicationRules";
import type { ObservationKind } from "./lib/observationRules";
import { dayOf } from "./lib/repeat";
import type { DocumentKind } from "./lib/documentRules";
import type { ValueLine } from "./lib/reportValueRules";
import type { TaskEvery } from "./lib/taskRepeats";
import type { ProjectColor, TaskShownTo } from "./lib/taskRules";
import type { VisitKind } from "./lib/visitRules";
import { demoPdf } from "./seedFiles";

// Made-up Members for preview deployments and end-to-end tests. The test
// accounts are WorkOS users that scripts/e2e/ensure-test-accounts.mjs keeps in
// the staging WorkOS environment; the stranger has no Member on purpose.
// example.org, not example.com: WorkOS staging binds example.com to a test
// SSO connection, which refuses password sign-in.
export const TEST_ACCOUNTS = {
  parent: { name: "Pat Example", email: "e2e-parent@example.org" },
  child: { name: "Sam Example", email: "e2e-child@example.org" },
  stranger: { name: "Stranger", email: "e2e-stranger@example.org" },
} as const;

export const DEMO_FAMILY_NAME = "The Example Family";

export const DEMO_MEMBERS = [
  { ...TEST_ACCOUNTS.parent, role: "parent" },
  { name: "Alex Example", email: "alex@example.org", role: "parent" },
  { ...TEST_ACCOUNTS.child, role: "child" },
  { name: "Robin Example", email: "robin@example.org", role: "child" },
] as const;

// Made-up Observations: for each Member, a kind and its newest value, with how
// far each older one, three days apart, moves from it. One with `usual` has a
// value on each day, enough for a Baseline: around `usual`, and at `value`
// on the last four days. No one's real health.
type DemoSeries = { kind: ObservationKind; value: number; second?: number; drift: number; usual?: number };
const DEMO_SERIES: Record<(typeof DEMO_MEMBERS)[number]["email"], DemoSeries[]> = {
  "e2e-parent@example.org": [
    { kind: "weight", value: 70, drift: 0.1 },
    { kind: "bloodPressure", value: 120, second: 80, drift: 0 },
    // Far enough for an Alert.
    { kind: "pulse", value: 75, drift: 1, usual: 60 },
  ],
  "alex@example.org": [
    { kind: "weight", value: 80, drift: 0.2 },
    { kind: "bodyFat", value: 20, drift: 0.1 },
    { kind: "sleep", value: 450, drift: 5 },
  ],
  "e2e-child@example.org": [
    { kind: "height", value: 150, drift: -0.05 },
    { kind: "weight", value: 40, drift: -0.05 },
  ],
  "robin@example.org": [
    { kind: "height", value: 130, drift: -0.05 },
    { kind: "sleep", value: 600, drift: -5, usual: 600 },
  ],
};
// Made-up Visits, by how many days from now. The one Pat had has no note yet,
// so the Health page asks what came of it.
const DEMO_VISITS: Record<(typeof DEMO_MEMBERS)[number]["email"], { kind: VisitKind; with: string; days: number; note?: string }[]> = {
  "e2e-parent@example.org": [
    { kind: "dentist", with: "Dr. Example", days: 17, note: "Six-month cleaning." },
    { kind: "doctor", with: "Family doctor", days: -6 },
    { kind: "other", with: "Physical therapy", days: -60, note: "Two exercises for the knee, every day." },
  ],
  "alex@example.org": [{ kind: "doctor", with: "Family doctor", days: -40, note: "All well." }],
  "e2e-child@example.org": [
    { kind: "dentist", with: "Dr. Example", days: 17 },
    { kind: "doctor", with: "Children's doctor", days: -20, note: "Yearly check-up. All well." },
  ],
  "robin@example.org": [{ kind: "dentist", with: "Dr. Example", days: 3 }],
};

export function demoVisits(email: (typeof DEMO_MEMBERS)[number]["email"], now: number) {
  return DEMO_VISITS[email].map(({ days, ...visit }) => ({ ...visit, at: now + days * DAY }));
}

// Made-up Medications: nothing with these names is sold. No Dose of them is
// marked yet, so there is one to mark at any time of the day.
const DEMO_TIME_ZONE = "America/New_York";
const DEMO_MEDICATIONS: Record<(typeof DEMO_MEMBERS)[number]["email"], { name: string; amount: string; hours: number[]; everyDays?: number }[]> = {
  "e2e-parent@example.org": [
    { name: "Example tablet", amount: "1 tablet", hours: [8, 20] },
    { name: "Example drops", amount: "2 drops", hours: [] },
    // Due today, whichever day that is.
    { name: "Example capsule", amount: "1 capsule", hours: [9], everyDays: 2 },
  ],
  "alex@example.org": [],
  "e2e-child@example.org": [{ name: "Example syrup", amount: "5 ml", hours: [7, 13, 19] }],
  "robin@example.org": [],
};

export function demoMedications(email: (typeof DEMO_MEMBERS)[number]["email"], now: number): MedicationFields[] {
  return DEMO_MEDICATIONS[email].map(({ name, amount, hours, everyDays }) => ({
    name,
    amount,
    times: hours.map((hour) => hour * 60),
    days: hours.length === 0 || everyDays ? [] : EVERY_DAY,
    every: everyDays ? { days: everyDays, first: dayOf(now, DEMO_TIME_ZONE) } : null,
    timeZone: DEMO_TIME_ZONE,
    remind: hours.length > 0,
  }));
}

// Made-up reports from a lab that does not exist, by how many days ago.
const DEMO_DOCUMENTS: Record<(typeof DEMO_MEMBERS)[number]["email"], { kind: DocumentKind; title: string; from: string; days: number; pages: string[][]; values: ValueLine[] }[]> = {
  "e2e-parent@example.org": [
    {
      kind: "labReport",
      title: "Lipid panel",
      from: "Example Lab",
      days: 7,
      pages: [
        ["EXAMPLE LAB (MADE UP)", "Name: Pat Example", "", "LDL cholesterol .... 142 mg/dL (under 100)", "HDL cholesterol .... 52 mg/dL (over 40)", "Triglycerides ...... 118 mg/dL (under 150)"],
        ["EXAMPLE LAB (MADE UP)", "Name: Pat Example", "", "Glucose, fasting ... 91 mg/dL (65 to 99)", "Vitamin D .......... 24 ng/mL (30 to 100)"],
      ],
      values: [
        { name: "LDL cholesterol", result: "142", unit: "mg/dL", range: "under 100" },
        { name: "HDL cholesterol", result: "52", unit: "mg/dL", range: "over 40" },
        { name: "Triglycerides", result: "118", unit: "mg/dL", range: "under 150" },
        { name: "Glucose, fasting", result: "91", unit: "mg/dL", range: "65 to 99" },
      ],
    },
    { kind: "bodyScan", title: "Body composition", from: "Example Imaging", days: 20, pages: [["EXAMPLE IMAGING (MADE UP)", "Name: Pat Example", "", "Body fat ........... 24.1 %", "Lean mass .......... 104.2 lb"]], values: [{ name: "Body fat", result: "24.1", unit: "%" }, { name: "Lean mass", result: "104.2", unit: "lb" }] },
  ],
  "alex@example.org": [],
  "e2e-child@example.org": [
    { kind: "labReport", title: "Iron", from: "Example Lab", days: 30, pages: [["EXAMPLE LAB (MADE UP)", "Name: Sam Example", "", "Ferritin ........... 38 ng/mL (15 to 150)"]], values: [{ name: "Ferritin", result: "38", unit: "ng/mL", range: "15 to 150" }] },
  ],
  "robin@example.org": [],
};

export function demoDocuments(email: (typeof DEMO_MEMBERS)[number]["email"], now: number) {
  return DEMO_DOCUMENTS[email].map(({ days, pages, ...typed }) => ({ ...typed, at: now - days * DAY, file: demoPdf(pages) }));
}

// What the made-up Members share, each way once: a Parent with the other, back,
// and a Child with the other Child. A Visit is the Owner's earliest.
type DemoEmail = (typeof DEMO_MEMBERS)[number]["email"];
export const DEMO_SHARES: { owner: DemoEmail; what: "kind" | "visit"; kind?: ObservationKind; with: DemoEmail }[] = [
  { owner: "e2e-parent@example.org", what: "kind", kind: "weight", with: "alex@example.org" },
  { owner: "alex@example.org", what: "visit", with: "e2e-parent@example.org" },
  { owner: "e2e-child@example.org", what: "visit", with: "robin@example.org" },
];

// The made-up Family's calendars, which the pretend Connector fills: one for each
// way to show a calendar. The band's is Robin's own.
export const DEMO_CALENDARS: { externalId: string; name: string; color: CalendarColor; shownTo: "everyone" | "parents" | readonly DemoEmail[]; owner?: DemoEmail }[] = [
  { externalId: PRETEND_CALENDARS.family, name: "Family", color: "teal", shownTo: "everyone" },
  { externalId: PRETEND_CALENDARS.parents, name: "Parents", color: "purple", shownTo: "parents" },
  { externalId: PRETEND_CALENDARS.band, name: "Robin's band", color: "orange", shownTo: ["e2e-parent@example.org", "robin@example.org"], owner: "robin@example.org" },
];
export const DEMO_CALENDAR_ZONE = DEMO_TIME_ZONE;

// Made-up Tasks, by how many days from today they are due: one shown in each way,
// one that is late, and one that repeats.
const DEMO_TASKS: { owner: DemoEmail; for?: DemoEmail; title: string; days?: number; minutes?: number; every?: TaskEvery; shownTo: TaskShownTo; notes?: string; subtasks?: string[] }[] = [
  { owner: "e2e-parent@example.org", for: "e2e-parent@example.org", title: "Renew the car insurance", days: -2, shownTo: "parents", notes: "Ask for the price without roadside help." },
  { owner: "e2e-parent@example.org", title: "Birthday present for Alex", days: 20, shownTo: "owner", notes: "The blue lamp from the shop on the corner." },
  { owner: "e2e-parent@example.org", title: "Water the plants", days: 0, shownTo: "everyone" },
  { owner: "e2e-parent@example.org", for: "e2e-child@example.org", title: "Pack for the lake weekend", days: 3, shownTo: "everyone", subtasks: ["Swimsuit", "Rain jacket", "A book"] },
  { owner: "alex@example.org", title: "Put the trash out", days: 1, every: "week", shownTo: "everyone", subtasks: ["Paper", "Glass"] },
  { owner: "alex@example.org", for: "alex@example.org", title: "Call the plumber", days: 0, minutes: 16 * 60, shownTo: "parents" },
  { owner: "e2e-child@example.org", for: "e2e-child@example.org", title: "Return the library books", days: 1, shownTo: "everyone" },
  { owner: "e2e-child@example.org", for: "e2e-child@example.org", title: "Practice the class speech", shownTo: "owner" },
  { owner: "robin@example.org", title: "Fix the bike light", shownTo: "everyone" },
];

export const demoTasks = (now: number) =>
  DEMO_TASKS.map(({ days, minutes, every, subtasks = [], ...task }) => ({
    ...task,
    ...(every && { repeats: { every, from: "due" as const, timeZone: DEMO_TIME_ZONE } }),
    ...(days !== undefined && { dueDay: dayOf(now, DEMO_TIME_ZONE) + days }),
    ...(minutes !== undefined && { dueMinutes: minutes, timeZone: DEMO_TIME_ZONE }),
    subtasks: subtasks.map((title) => ({ title })),
  }));

// Made-up Projects, one that everyone sees and a Private one, with their Tasks by
// the number of the section.
export const DEMO_PROJECTS: {
  owner: DemoEmail;
  name: string;
  color: ProjectColor;
  shownTo: TaskShownTo;
  sections: string[];
  tasks: { owner: DemoEmail; for?: DemoEmail; title: string; section?: number }[];
}[] = [
  {
    ...{ owner: "e2e-parent@example.org", name: "Paint the shed", color: "teal", shownTo: "everyone", sections: ["Buy", "Do"] },
    tasks: [
      { owner: "e2e-parent@example.org", for: "e2e-parent@example.org", title: "Buy green paint", section: 0 },
      { owner: "alex@example.org", for: "e2e-child@example.org", title: "Sand the door", section: 1 },
      { owner: "e2e-child@example.org", title: "Pick a color for the shelf", section: 1 },
      { owner: "e2e-parent@example.org", title: "Ask to borrow a ladder" },
    ],
  },
  {
    ...{ owner: "e2e-parent@example.org", name: "Alex's birthday", color: "orange", shownTo: "owner", sections: [] },
    tasks: [{ owner: "e2e-parent@example.org", for: "e2e-parent@example.org", title: "Book the boat" }],
  },
];

// The made-up Shopping List. What was `bought` some times is off it.
export const DEMO_ITEMS: { addedBy: DemoEmail; name: string; amount?: string; got?: true; bought?: number }[] = [
  { addedBy: "e2e-parent@example.org", name: "Coffee", amount: "a bag", bought: 3 },
  { addedBy: "e2e-parent@example.org", name: "Oranges", amount: "a net" },
  { addedBy: "e2e-child@example.org", name: "Strawberry jam" },
  { addedBy: "alex@example.org", name: "Rice", amount: "2 bags" },
  { addedBy: "robin@example.org", name: "Dish soap" },
  { addedBy: "alex@example.org", name: "Matches", got: true },
];

// The made-up Recipes, of which one is the Child's.
export const DEMO_RECIPES: { addedBy: DemoEmail; name: string; servings?: string; ingredients: string; steps: string }[] = [
  {
    ...{ addedBy: "e2e-parent@example.org", name: "Red lentil soup", servings: "6" },
    ingredients: "2 cups red lentils\n1 onion, chopped\n2 carrots, peeled and diced\n1 can (14 oz) tomatoes\n1 tsp cumin\n\nFor the top:\n1 lime\nYogurt, to serve",
    steps: "Soften the onion and the carrots in a large pot.\nAdd the lentils, the tomatoes, the cumin and 6 cups of water. Simmer for 25 minutes.\nBlend half of it and stir it back in.\nServe with lime and yogurt.",
  },
  {
    ...{ addedBy: "e2e-child@example.org", name: "Banana pancakes", servings: "4" },
    ingredients: "2 ripe bananas\n2 eggs\n1 cup flour\n1 cup milk\n1 tsp baking powder",
    steps: "1. Mash the bananas.\n2. Whisk in the rest.\n3. Cook small pancakes on a hot pan.",
  },
  {
    ...{ addedBy: "alex@example.org", name: "Sheet-pan chicken", servings: "4" },
    ingredients: "1.5 lb chicken thighs\n3 bell peppers, sliced\n1 onion, cut into wedges\n2 tbsp olive oil\nSalt and pepper to taste",
    steps: "Heat the oven to 425 °F.\nToss everything with the oil on a sheet pan.\nRoast for 25 minutes.",
  },
];

// The made-up Meal Plan, by the days from the day of the seed on. The days between are not
// planned yet. Two are Recipes, by their names.
export const DEMO_MEALS: { plannedBy: DemoEmail; inDays: number; slot?: Slot; words: string; servings?: number }[] = [
  { plannedBy: "e2e-parent@example.org", inDays: 0, words: "Red lentil soup" },
  { plannedBy: "alex@example.org", inDays: 1, words: "Pasta with peas" },
  { plannedBy: "alex@example.org", inDays: 3, words: "Sheet-pan chicken", servings: 7 },
  { plannedBy: "e2e-parent@example.org", inDays: 5, slot: "breakfast", words: "Oatmeal" },
];
export const DEMO_WISHES: { by: DemoEmail; words: string }[] = [
  { by: "e2e-child@example.org", words: "Banana pancakes" },
  { by: "robin@example.org", words: "Pizza with everything" },
];

// The made-up Notes, of each way that one is shown. None holds anything like a code: it would
// be what the page asks nobody to write, and an export with one in it is not kept.
export const DEMO_NOTES: { owner: DemoEmail; title: string; text: string; shownTo: "owner" | "parents" | "everyone" }[] = [
  { owner: "e2e-parent@example.org", title: "Sizes", text: "Sam:\n- Shoes 5, wide\n- Coat 12\n\nRobin:\n- Shoes 2\n- Helmet small", shownTo: "everyone" },
  { owner: "alex@example.org", title: "For the sitter", text: "Bedtimes:\n- Robin at 8, with one story\n- Sam at 9\n\nThe spare blankets are in the hall closet.", shownTo: "everyone" },
  { owner: "alex@example.org", title: "What the plumber said", text: "Let the water heater alone until spring. Then ask for an offer from two others.", shownTo: "parents" },
  { owner: "e2e-parent@example.org", title: "Ideas for presents", text: "Robin: a kite\nAlex: the cookbook from the market", shownTo: "owner" },
  { owner: "e2e-child@example.org", title: "Books I want to read", text: "The one with the lighthouse\nThe second one about the dragons", shownTo: "owner" },
];

// The made-up agenda of the Family Meeting, and when that is.
export const DEMO_AGENDA: { addedBy: DemoEmail; text: string; shownTo: "everyone" | "parents" }[] = [
  { addedBy: "robin@example.org", text: "Whose turn is it to pick the movie?", shownTo: "everyone" },
  { addedBy: "alex@example.org", text: "Where do we go on the first warm Saturday?", shownTo: "everyone" },
  { addedBy: "e2e-child@example.org", text: "I want to go to bed half an hour later on Fridays", shownTo: "parents" },
];
export const DEMO_MEETING = { weekday: 0, minutes: 17 * 60, timeZone: DEMO_CALENDAR_ZONE };
// A Meeting that is over, of a week before the seed runs.
export const DEMO_PAST_MEETING: { items: PastItem[]; improve: LineFields[] } = {
  items: [
    {
      text: "Who waters the tomatoes while we are away?",
      lines: [
        { kind: "minute", text: "The neighbors asked last time whether they can do it again" },
        { kind: "decision", text: "We ask the neighbors, and bring them a jar of tomato sauce" },
      ],
    },
    { text: "", isWordless: true, lines: [{ kind: "decision", text: "We talk about it again in a month" }] },
    { text: "A board game evening", lines: [] },
  ],
  improve: [{ kind: "minute", text: "Nobody looks at a phone during dinner" }],
};
// And one of the Parents, which the tests look for as a Child.
export const DEMO_PAST_PARENTS_MEETING: typeof DEMO_PAST_MEETING = {
  items: [
    {
      text: "Pocket money from the new year on",
      lines: [
        { kind: "minute", text: "Both of us want to keep it the same for everybody" },
        { kind: "decision", text: "We bring it to the next Family Meeting" },
      ],
    },
  ],
  improve: [{ kind: "minute", text: "One of us reads aloud, the other one writes" }],
};

const DEMO_POINTS = 10;
const DEMO_DAYS = 45;
const DAY = 24 * 60 * 60 * 1000;

export function demoObservations(email: (typeof DEMO_MEMBERS)[number]["email"], now: number) {
  return DEMO_SERIES[email].flatMap(({ kind, value, second, drift, usual }) =>
    usual === undefined
      ? Array.from({ length: DEMO_POINTS }, (_, i) => ({ kind, at: now - i * 3 * DAY, value: value + i * drift, second }))
      : Array.from({ length: DEMO_DAYS }, (_, i) => ({ kind, at: now - i * DAY, value: i < 4 ? value : usual + ((i % 5) - 2) * drift, second })),
  );
}
