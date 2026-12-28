---
status: accepted
---

# What the Meals need is added up, and never made less

Five dinners want onions, and nobody wants five lines of onions in the shop. But a Recipe is the text that somebody typed ([ADR-0016](0016-a-recipe-is-the-text-that-somebody-typed.md)), and "2 cups" and "300 g" of rice have no sum that the app could know. A wrong sum is worse than none: the Family finds out while it cooks. So the app adds up what it surely can, and shows the rest as it is written.

## Consequences

- **Only the same thing in the same kind of unit is added up:** g and kg, ml and l, tsp, tbsp and cup, oz and lb, or a plain number. Never cups to grams. What has no sum stands side by side: "1 can + 200 g". A thing that is wanted once without an amount says so: "2 + some". A line that says how much in a way that the app does not read ("⅛ tsp salt") says how many times it is needed: "× 2".
- **A sum is rounded up**, to what somebody can buy or measure: a whole egg, a quarter of a cup, 10 g. "2 to 3" twice is "4 to 6".
- **A Meal scales its Recipe, and the page says by how much.** Whoever said who eats, or for how many, gets that, more or less. Where nobody did, everyone eats, and a Recipe for more people than the Family has is cooked whole: the rest are leftovers. "4 to 6" is enough for four when more is needed. A Recipe that does not say for how many it is ("12 muffins") is taken as it is written, and the page says that too.
- **Nothing goes on the list before a person saw it.** One press opens the page, a tick says that something is at home, and the next press sends the rest. A tick is for as much as was needed then: when another Meal wants more of that thing, the page asks again. It is for that one press too: the Meals after these use what is left, so the page asks anew. An Item that is on the list with an amount keeps that. The page says that this one is not added, and so does the message after the press, with both amounts, because whoever shops sees only what the list has. Where an Item does not hold all of a long amount, both say that too.
- **A Meal remembers that it is on the list, with a print of what it needed then.** It is left out the next time. When its Recipe, who eats or for how many changed since, the page says so, and a person decides: the app does not know what of the earlier amount was bought. This is a table of its own (`mealsListed`), so a Meal has no field that older code would refuse.
- **A press counts as a whole or not at all.** It names each Meal as the page showed it, and each Item of the list that these Meals count on. When what one of them needs changed, or somebody else put it on the list meanwhile, nothing is written and the page shows how it is now. The same goes when such an Item was got, taken off or changed: nobody would buy it for them. A Meal that only moved to another day needs the same, so the press counts. When the list has no room for all of it, what fits comes and the Meals stay to be done.
- **The way back is for the whole press too.** What somebody got, changed or added meanwhile stays, and so does a Meal that somebody put on the list again since: the message says so. A Meal that went off the plan and came back is found by the id it had. One earlier press is remembered for each Meal, and no more.
- **Nothing leaves the list by itself.** A Meal that is moved keeps its place there. One that is taken off or changed says that what it needed was put there and that this changes nothing there: another Meal can need it too.
- **Whoever may put an Item on the list may do this**, a Child with Act too. An Agent gets no tool for it yet.
