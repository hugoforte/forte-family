---
status: accepted
---

# A Note is no place for a secret

A family wants to write down its shoe sizes and which filter fits the dishwasher. The next thing that it writes in the same place is the door code. A Note is read by whoever may see it, on a phone that lies on the table, and it is in the Backup of every night. A password manager is made for a door code, and this app is not.

At the same time a Note can hold words that hurt when the wrong person reads them. So there are two questions here: what does not belong in a Note, and who reads what is in one.

## Decision

**The app says what a Note is not for, and stops nobody.** Above the text of each Note stands: "Not for passwords or door codes. Whoever sees this Note can read them, and they stay in the Backups for up to 30 nights. Write where to find them instead." When a text looks like a password or a code, a second sentence says so while it is typed. It never blocks, and nothing about it is saved or sent: `src/lib/secretHint.ts` runs on the phone alone.

**No encryption of its own, and no promise of one.** A Note that only its Owner can open with a password of their own is lost when they forget it, cannot be searched, and invites what does not belong here. The text is kept like every other text in the app. Who has the key to the Backup, or to the deployment, can read it.

**One door.** Only `convex/lib/notes.ts` reads or writes the tables `notes` and `noteTexts`. A Note is for everyone, for the Parents, or for its Owner; a Parent also reads what a Child keeps, and the form tells the Child so before the first word. Whoever may not see a Note gets the words for one that never was. The table in `convex/notes.test.ts` calls each public function as each kind of caller and lays the whole answer beside that of a Family without the hidden Notes.

## Consequences

- **The page does not say what it hides.** The part "Not for everyone" is there for every Member with the same words, closed at each visit, and the search says "Look under “Not for everyone” too" whether or not it found something there. Whether there is a field to search in depends on the Notes for everyone alone: many in the closed part have a field of their own inside of it, and what is typed there never shows in the other one. The Parent's phone lies on the table as well.
- **No title leaves the page.** Not in the address, the title of the tab, the Activity, a Proposal's summary, a notice or a log. A Parent opens a Proposal to read what it would write, and whoever asked can read it too. The words of a decided Proposal are deleted.
- **The Activity has a line only when a Parent deletes the Note of somebody else, or brings it back.** It says whose, and not which.
- **A new Note starts at everyone, and only a press on the button adds it.** The names of who can read it stand right above that button, so Enter in the title goes to the text and does not send the form.
- **Only its Owner chooses who sees a Note**, and a Parent for one of a Child. Before more or fewer people see it, the form asks with their names. The server refuses a change to a Note that somebody else changed since, so the answer is about the text that whoever gave it has read.
- **Deleting has no question, because it has an Undo for ten minutes.** The Note keeps its row for that time, and only whoever deleted it hears of it. So the Undo is there after a reload, on another phone, and when the answer got lost. After that the text is gone, except from the Backups of the last 30 nights, and the page says that before and after. A Backup keeps no timers, so a look each hour takes what a restore brought back without one (`convex/crons.ts`).
- **A Note is plain text.** A line that ends with a colon is a heading. A link is not pressed: nothing here is worth a second way to the open web ([ADR-0017](0017-a-page-of-the-open-web-has-one-way-in.md)).
- **No Agent opens a Note**, whatever a Parent has set for it before. The page for Access says so.
- **When a Member leaves**, what they showed to others stays and belongs to the Parent who removes them. What they kept for themselves is deleted, and the question before says so.

What this cannot do: the hint knows words such as "password", "PIN" and "code" with something behind them that looks like one. It does not see a bare "Fluffy2019!" under the name of a shop, and says nothing of the password that guests get, which is there to be handed out. It warns at a few honest notes, such as a printer's "Code on the box is N9K08AE". `src/lib/secretHint.test.ts` holds that these stay few, because a hint that comes often is read by nobody.
