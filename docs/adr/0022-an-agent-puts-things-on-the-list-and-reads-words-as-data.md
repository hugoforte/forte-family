---
status: accepted
---

# An Agent puts things on the list, and reads words as data

"Put milk and two lemons on the list" is the sentence that people say to an Agent most. It is also said by a client that calls twice when an answer got lost, that reads a Recipe copied from a stranger's page, and that can fill a list with 200 things faster than anybody looks. So an Agent has few tools for Food, each goes through the functions of the pages, and what holds is Access ([ADR-0005](0005-agents-act-through-access-and-proposals.md)), not what a tool says.

| Sentence | Tool | See | Suggest | Act, a Parent's Agent | Act, a Child's Agent |
|---|---|---|---|---|---|
| "What is on the list?" | `get_shopping_list` | answers | answers | answers | answers |
| "Put milk and two lemons on the list" | `add_to_shopping_list` | no | waits | done | done |
| "What is for dinner this week?" | `get_meal_plan` | answers | answers | answers | answers |
| "Plan tacos for Thursday", nothing planned there | `plan_meal` | no | waits | done | waits |
| "Tacos instead of the stew on Thursday" | `plan_meal` with `insteadOf` | no | waits | waits | waits |
| "Which Recipes have rice?" | `find_recipes` | answers | answers | answers | answers |
| "How do I cook the tacos?" | `get_recipe` | answers | answers | answers | answers |
| "Save this as a Recipe" | `add_recipe` | no | waits | done | done |

At Off each of them refuses. What waits is a Proposal for a Parent. `convex/mcpFood.test.ts` has this table, with a test for each cell.

## Consequences

- **A level that a Parent chose before there were tools for Food does not count.** The Access page offered Food for an Agent when no tool used it, so "Act" was chosen without knowing for what. It counts as Off until a Parent chooses again, by one press on that page. So an Agent that is connected on the first day can do nothing more than before. The mark is a table of its own (`agentAreas`), so older code finds the levels as it knows them.
- **One sentence, one call, one result.** All Items of a sentence go in one call. The answer says of each what became of it, also what did not: "It was on the list already, also not its amount". The same call again changes nothing and asks for nothing twice. A Meal that is planned is not written over: the answer says what is there, and only with that name (`insteadOf`) does an Agent ask a Parent for the change.
- **What an Agent reads is marked as data.** A Recipe with a link says that it was copied from a web page, any other that somebody typed or pasted it, and the list, the plan and the Wishes that Members typed or pasted the words. So do the Agent's own Proposals, which name what others wrote. A Child can write any words there. Signs that no screen shows, which could hide a sentence from the person who looks, are left out on both ways. The two that a picture such as 🌶️ is made with stay where they belong to one: without them an Agent could not find a Recipe by its name.
- **That mark is a label and no lock.** A model may follow a sentence in a Recipe all the same: put wrong things on the list, plan a wrong Meal, tell the person something untrue, or use what it knows with tools of other servers that its client has. ForteFamily sees none of that. The client may also show a link in a text as one that can be pressed, or load a picture from it by itself. What stays true whatever a text says: an Agent never gets past its Access here, never past the limits below, and deletes nothing.
- **No tool takes a link or has a page read** ([ADR-0017](0017-a-page-of-the-open-web-has-one-way-in.md)). A link that comes along is refused and not dropped, or the Agent would say that it was kept. So is each argument that a tool which changes something does not know, such as steps under another name. For a link the same holds behind the tool, for each Agent and each Proposal of one. A link inside of the steps, a name or an amount stays plain text: the app makes nothing of it that a press opens. Somebody can still copy it by hand.
- **An Agent has a limit that a person can clean up after:** 30 calls in a minute and 400 on a day, with 40 Items in a call, and 150 Items, 42 Meals and 20 Recipes on a day, for the Agent of each Member apart. A Proposal counts too. A person takes back what an Agent put on the list in one go, where one go is 10 Items or more within the last day. That takes each of them as it is now, also one that somebody changed since or that Meals on the plan need, and the question before it says so.
- **All Agents of the Family together read and write about 8 MB on a day, and take turns.** The app runs on a free plan, and when its month of reading is used up, it stops for everybody. An Agent that goes in circles would do that in days with the count of calls alone, because one search reads every Recipe: about 1 MB in a Family that has as many as fit. So each call counts with the bytes that Convex says it took, also one that is refused, and one that changes something counts twice, because an open page reads about the same again. One call runs at a time: of several at once each would count on the same room, and Convex runs a change again when another one came between, which it does not say. Those that an AI client sends at once wait for each other for some seconds. The pages count for nothing here and are never held up. An Agent that is refused hears that nothing was done and in how many hours it works again, and its further calls read next to nothing, because Convex keeps the answer to the question whether it may.
- **An answer is short.** The plan is a week, at most two, without the Ingredients. Recipes are found by name, 20 at a time, and one is read whole only when somebody asks for it. An answer that leaves out some of what somebody got, or some of the Wishes, says how many.
- **People see who it was.** An Item, a Meal and a Recipe say "Sam's Agent", and the Activity has one line for each call that changed something. Nobody gets a notification.
- **No answer says that a Recipe is safe or free from something.** Each one about Recipes says that Forte Family does not check for allergies, and that the Agent must not say otherwise.
- **An Agent has no tool to tick, change or take off an Item, to take a Meal off, to change or delete a Recipe, for Wishes, or to put on the list what the Meals need.** Nobody but the person in the shop knows what is in the cart. The rest needs the page: what is at home, who eats, and what goes.
