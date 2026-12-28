---
status: accepted
---

# A Recipe is the text that somebody typed

A Recipe comes from a message, a card or a head, and no two are written alike. A form with a field for each amount, unit and step takes longer than to cook the dish, so nobody fills it in. And a program that takes a text apart loses something of it each time that it reads it wrong. So a Recipe is a name and two texts, the Ingredients and the steps, kept in the words and the lines that somebody typed or pasted. The app works out what is a line, a heading or an amount each time that it shows them, and writes none of that down.

## Consequences

- **A name is enough.** The rest can come later, from another person too.
- **A line that the app reads wrong is a small fault.** The Recipe itself still says what was typed, and a better reader is better for every Recipe that is there, with no row to change. A line is one Ingredient. One that ends with a colon is a heading.
- **What comes later needs no change of these rows.** A Recipe from a web link puts its lines in the same two texts, and where it is from is beside them ([ADR-0017](0017-a-page-of-the-open-web-has-one-way-in.md)). A Meal refers to a Recipe by its id, and reads for how many it is from what is typed there. Amounts of the same thing are added up from the lines.
- **No two Recipes have the same name**, without a look at capitals or spaces, because the list shows no more than names. The very same Recipe sent again by the same Member is the one that is there, so an answer that got lost makes no second one.
- **A Recipe that somebody else changed is not written over.** A change says which version it is for. What was typed stays in the form, and the form shows the parts that are new. Whoever goes on with the current version loses only what they typed in those parts.
- **The text of a Recipe is in a table of its own**, apart from its name and the words to find it by. The list reads one small document for each Recipe, at most 500, and the phone does the search: a key that is pressed asks the backend nothing. A search goes through names and Ingredients, and not through the steps.
- **Everyone with Access to Food sees every Recipe.** A Child adds Recipes, and changes and deletes their own; the rest waits as a Proposal. The Parent who decides can read the whole text first, because the line of the Proposal does not hold it. An Agent adds Recipes with Act ([ADR-0022](0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)). It has no tool to change one, and each change by an Agent would wait as a Proposal, as a delete does: a change writes over the only copy of what a person typed, and an Agent with Act does only what can be undone ([ADR-0005](0005-agents-act-through-access-and-proposals.md)). The Activity has a line for a Recipe that was deleted, for one that an Agent added, and for each Proposal.
- **The Ingredients go on the Shopping List by the way of a pasted list**, with the same function, the same limits and the same way back ([ADR-0015](0015-the-shopping-list-has-one-row-for-each-thing.md)). What is on the list already stays one Item. A Member first ticks what is at home, and that is written down nowhere: it says nothing of the next time.
- **An amount goes along as it is typed.** Two lines of the same thing become one Item, with their amounts added up where that is sure ([ADR-0020](0020-what-the-meals-need-is-never-made-less.md)). One line with two amounts ("2 eggs + 1 yolk", "1 onion or 2 shallots") goes along whole, as the name of the Item. An Item that is on the list already keeps its own amount, and the page says that the one of the Recipe is not added.
- **A Member who leaves** takes no Recipe along. Their name goes from it.
- **No name or text of a Recipe goes into a log, an error, an address or the title of a page.** A public function takes its arguments unchecked and the code parses them, and none declares `returns`, as in Tasks ([ADR-0014](0014-a-task-is-checked-by-record.md)).
- **The app says nothing of its own about a dish:** not whether it is healthy, and not what it is free from. It shows what a person typed, or checked and saved.

What this cannot do: what is typed in the form is kept while the app is open, on every page of it, but not after the browser closes it. A phone that is short of memory can do that to an app in the background.
