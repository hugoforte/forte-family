// What somebody can say to an outside AI client for each tool of the MCP server, for the page
// "Your Agent". Each sentence says which operation the backend checks for it, and whether it
// works comes from decide, as in the tool itself. yourAgent.test.ts runs the tool of each at
// every level of Access, and fails for a tool that has no sentence here.
import { decide, type AccessLevel, type Area, type Operation } from "./accessRules";

export type Role = "parent" | "child";
export type Sentence = {
  tool: string;
  words: string;
  does: Operation;
  // Only a Member of this role says it so. The other one has words of their own for the same
  // tool, or their Agent is refused.
  from?: Role;
};

// Answered at every level, also with Off everywhere.
export const WHO_ARE_YOU: Sentence = { tool: "who_am_i", words: "Whose Agent are you in ForteFamily, and what may you do there?", does: "read" };
// These need Access to some Area, and no particular one.
export const ABOUT_THE_FAMILY: readonly Sentence[] = [
  { tool: "list_members", words: "Who is in our Family?", does: "read" },
  { tool: "my_proposals", words: "What did you ask a Parent for, and what was the answer?", does: "read" },
];

// The ones that most people want come first: the page shows a few and the rest on request.
export const IN_AREAS: Partial<Record<Area, readonly Sentence[]>> = {
  choresAndRewards: [
    { tool: "list_chores", words: "Which Chores are there to do?", does: "read" },
    { tool: "mark_chore_done", words: "I did my Chore. Mark it done.", does: "doOwn", from: "child" },
    { tool: "add_chore", words: "Add a Chore that any of the children may do: water the plants, 5 Points.", does: "add", from: "parent" },
    { tool: "points", words: "How many Points does each of the children have?", does: "read", from: "parent" },
    { tool: "points", words: "How many Points do I have, and what for?", does: "read", from: "child" },
    { tool: "list_rewards", words: "Which Rewards are there, and what do they cost?", does: "read" },
    { tool: "buy_reward", words: "Which Reward do my Points buy? Buy it once I say yes.", does: "doOwn", from: "child" },
    { tool: "add_chore", words: "Give one of the children a Chore: tidy the bookshelf, 10 Points.", does: "assignChore", from: "parent" },
    { tool: "add_chore", words: "Ask for a Chore for me: tidy the bookshelf, 10 Points.", does: "assignChore", from: "child" },
    { tool: "add_reward", words: "Ask for a new Reward: choose the movie, 30 Points.", does: "changeReward" },
    { tool: "change_reward", words: "Ask for one of the Rewards to cost less.", does: "changeReward" },
  ],
  food: [
    { tool: "get_shopping_list", words: "What is on the Shopping List?", does: "read" },
    { tool: "add_to_shopping_list", words: "Put milk and two lemons on the Shopping List.", does: "doOwn" },
    { tool: "get_meal_plan", words: "What is for dinner this week?", does: "read" },
    { tool: "plan_meal", words: "Plan tacos for the next evening that has no dinner yet.", does: "add" },
    { tool: "find_recipes", words: "Which of our Recipes have chicken in them?", does: "read" },
    { tool: "get_recipe", words: "Read me one of our Recipes, step by step.", does: "read" },
    { tool: "add_recipe", words: "Save the text that I paste here as a Recipe.", does: "doOwn" },
    { tool: "plan_meal", words: "Plan tacos for tonight instead of what is planned.", does: "delete" },
  ],
  training: [
    { tool: "list_workouts", words: "What did I train in the last two weeks?", does: "read" },
    { tool: "log_workout", words: "Log my Workout of this morning: squats, 5 sets of 5 with 40 kilograms.", does: "doOwn" },
    { tool: "get_program", words: "What is the next workout of my Program?", does: "read" },
    { tool: "change_workout", words: "Change my last Workout: it took 45 minutes.", does: "doOwn" },
    { tool: "find_exercises", words: "Which kinds of squats can I log?", does: "read" },
    { tool: "log_workout", words: "Log a Workout for somebody else in the Family.", does: "add" },
    { tool: "change_workout", words: "Correct the last Workout of somebody else in the Family.", does: "edit" },
    { tool: "add_exercise", words: "Add an Exercise that is not in the list yet: sandbag carry.", does: "add" },
    { tool: "delete_workout", words: "Delete my last Workout.", does: "delete" },
  ],
  meetings: [{ tool: "add_agenda_item", words: "Put the summer holiday on the agenda of the Family Meeting.", does: "doOwn" }],
};

export type Offer = {
  words: string;
  // It waits for a Parent as a Proposal.
  asks: boolean;
};

const offer = (say: readonly Sentence[], role: Role, decision: (does: Operation) => ReturnType<typeof decide>): Offer[] =>
  say.flatMap(({ words, does, from }) => {
    const became = from === undefined || from === role ? decision(does) : "refuse";
    return became === "refuse" ? [] : [{ words, asks: became === "propose" }];
  });

// What works in an Area at this level for the Agent of a Parent or of a Child.
export const offersIn = (area: Area, level: AccessLevel, role: Role): Offer[] => offer(IN_AREAS[area] ?? [], role, (does) => decide("agent", level, does, { area, child: role === "child" }));

// What it reads there at this level leaves the Family.
export const readsIn = (area: Area, level: AccessLevel): boolean => level !== "off" && (IN_AREAS[area] ?? []).some(({ does }) => does === "read");

export const offersAnywhere = (hasAccess: boolean, role: Role): Offer[] => offer([WHO_ARE_YOU, ...(hasAccess ? ABOUT_THE_FAMILY : [])], role, () => "allow");
