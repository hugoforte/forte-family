---
status: accepted
---

# A page of the open web has one way in

A Member pastes a link to a Recipe, and the backend reads that page, because a browser may not read another site's page. So a stranger's server decides what the backend gets, and whoever owns the name in the link decides which machine it asks. That is how a server is made to look behind its own walls, to wait for ever, to unpack a gigabyte, or to carry out what it knows in an address. So there is one file that asks a stranger for anything, `convex/lib/readPage.ts`, and what it does not allow has no other way.

It looks the name up itself, and it goes on only when every address of that name is public. It then connects to one of those addresses and not to the name, so nothing looks the name up a second time and gets another answer. The certificate still has to be that of the name. The other end of the connection is compared with the address once more, and nothing is sent before that. We tried all of this on a Convex backend on a PC, whose actions run in Node as they do in Convex's cloud. That a page is read there too, a test on each preview shows ([ci-and-deploy.md](../guides/ci-and-deploy.md), "A page read in Convex's cloud").

## Consequences

- **Only a person's press reads a page.** The Member has to be one who adds a Recipe without a Parent, and has 20 a day, found or not. An Agent has no way to it at any Access: an address can carry out what the Agent knows, and what it reads can steer it. `convex/lib/shoppingAccess.test.ts` has the list of the files that may ask, and a new one there is looked at.
- **A link is https at its usual port, with no user in it, and names a host of the internet.** An address is none, in any spelling, and neither is a name with a dot at its end. A redirect is checked from the start, as the first link was, and there are at most four.
- **A page has ten seconds in all and two megabytes, counted as they are sent and once more unpacked, and has to say that it is HTML.**
- **One answer, whatever the reason:** "This page could not be read. Paste the Recipe instead." Another one for each reason would tell what is at an address. The form keeps the link, takes the title of the page for a name when there is one, and the boxes to paste into are right there.
- **The site learns that somebody asked, and nothing of whom.** There is no cookie, no referrer, no language, and the name of the program says what it does and not whose it is. The link and the page go to no log and into no error.
- **A site that refuses a server is left alone.** The app does not dress up as a browser and does not try again in another way.
- **The page itself is never run, shown or kept.** The app takes the first Recipe that the page describes for machines, as [schema.org](https://schema.org/Recipe) says. It takes the name, for how many, how long, the Ingredients and the steps, as plain text without tags and without signs that nobody can see. It takes no picture, no description, no review, and nothing about diets, allergies or nutrition, because the app says nothing of its own about a dish ([ADR-0016](0016-a-recipe-is-the-text-that-somebody-typed.md)).
- **Nothing is kept before the Member saves.** The form is filled in, the Member checks it, and from there it is a Recipe like any other that somebody typed.
- **A Recipe keeps the link to its page**, without what follows people around (`utm_source` and the like), and shows it as the name of the site. How long it takes is a text, as for how many it is. Both are in a table of their own, `recipeSources`, and the count of a day is in `recipeReads`. So the code can go back one step and find every row that it knows as it was.
- **The text of a page can still try to steer an Agent that reads the Recipe later.** No filter finds that with certainty. The tool that reads a Recipe says that the text is copied and no instruction, and what that does not stop is in [ADR-0022](0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md). What holds is Access.
- **A link that an Agent proposes can carry data out once a person presses it**, whether to have the page read or to open it: what the Agent knows can stand in the address. So no tool takes one, and a Recipe of an Agent with a link is refused, as a Proposal too.

What this cannot do: some sites refuse any server, some have no description for machines, and some describe a Recipe wrong, so the Member has to check it.
