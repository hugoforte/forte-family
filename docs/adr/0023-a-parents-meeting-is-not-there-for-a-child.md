---
status: accepted
---

# A Parents' Meeting is not there for a Child

The Parents talk about their children, and write down what they said. Nothing in the app hurts a child more than to read that, and to know that there is something which they may not read comes close. So a Child does not learn that there is such a Meeting: not from an answer, a number, a refusal, a button or an address.

It is the same thing as a Family Meeting in every other way: an agenda, one who leads, lines, Decisions, Tasks, a look back. A copy of all that would be a second place to forget a rule in.

## Decision

**The same tables and the same functions, with a kind.** A row of `meetings` is of the kind "family" or "parents", and everything else hangs on its ID. Each function in `convex/lib/familyMeeting.ts` takes the kind last, and is about the Family Meeting without one. So whatever forgets the kind shows no Parents' Meeting. Code from before this Meeting asks for the kind "family" too, so to take this back shows nothing of it to anybody.

**One door.** `seatOf` in that file lets in whoever asks. For a Parents' Meeting it turns away everybody who is not a Parent before it reads anything, with the words for a Meeting that never was. The kind is never in what a page sends: `convex/parentsMeeting.ts` has a function of its own for each thing, and names it. The ID of a Parents' Meeting gives "There is no such Meeting" in `convex/familyMeeting.ts`, also to a Parent.

**A test that finds what is forgotten.** `convex/parentsMeetingHidden.test.ts` takes every public function of the backend from its files, so a new one is in it by itself, and fails until it says with what it is to be called. It calls each one as a Child in two Families that are alike, but that one has Parents' Meetings. The answers and the refusals have to be the same.

## Consequences

- **Its agenda is the list "For the Parents first"** ([ADR-0019](0019-who-wrote-an-agenda-item-stays-with-the-server.md)). There is no second list, and nobody has to say for which Meeting something is.
- **What a Child wrote is only looked at.** One that a Parent wrote goes into the Meeting once the Parents talked about it, as in a Family Meeting. One of a Child stays where it is, with the same version, state and buttons, and so does one that was taken out of the Family Meeting: were it gone or changed, whoever wrote it would see that the Parents talked about it. The Meeting has its key and none of its words. It waits for the next Meeting again, until a Parent takes it off or gives it back, and the page says so. "Keep no words of this" deletes what the Parents wrote under it, and not the Item.
- **Its Tasks are Tasks of the Parents.** They are for one of the Parents or for Anyone of them, every Parent sees them, and no Child. Nothing on such a Task says where it came from. A Child cannot be chosen, because the Task would then have to be shown to them.
- **Before a Child sees its words, the app asks.** A Parent can show such a Task to everyone, move it to a Project that a Child sees, or show the whole Project. A Child sees each Project of their own, also one that is not for everyone. The server refuses that until the Parent has said that they read the words once more. It refuses it to a Parent alone: a Child who asks to show their Project hears nothing of it, and the Parent who says yes has the usual question. Only after that can the Task be for a Child, or become a Chore. The yes for a whole Project is to its Tasks as they were then: when the other Parent changed one meanwhile, the server asks again. Nothing is asked once the page is gone, because whoever signed out may have given the phone to a Child.
- **Where a Task came from is noted for as long as the Task is there**, in a table of its own, `tasksOfParents`. The link to the Meeting is not enough: it goes when the Meeting or its words are deleted, and when whoever had to do the Task leaves the Family. The next one of a Task that repeats gets the same note. A Project Template is a copy without it, so the template and the Tasks that it makes have only the usual question that names who will see them. When a Task was added and when it was done is older than the moment when it was shown, as for every Task.
- **The page is closed until somebody opens it.** Its title is "Meetings", and it does not say what is behind the button. So it is after a step back, a reload, a way back from a Task and an address that somebody types. It closes by itself when it is out of sight, and after ten minutes without a touch. What was typed waits behind it.
- **All of it has one address**, `/meetings/parents`. Which page of it is open is in the state that goes with the tab, so the history of the browser says neither that a Meeting was held nor when. The title of the tab is that of the app. For a Child the address is like any that is not there.
- **The way in is behind "For the Parents first"** on the page of the agenda, which is closed too, and looks the same whether or not a Meeting is under way. Neither Home nor the page of the Family Meeting says a word of it.
- **What is typed in one Meeting is never on a page of the other.** Each kind has its own memory above the pages. The question at a sign-out says "a Meeting".
- **Every Parent reads all of it, also who becomes a Parent later**, and the page says that where the Parents write. A Member is a Parent or not, and a second rule about who was one when would be one to forget. Who is no Parent any more has nothing of it from then on. A Parent alone can hold one: it is a place to think, and the other one reads it later.
- **No line in the Activity, and no notice.** The Activity is for Parents alone, but a notice shows on a locked phone. Whoever starts one tells the other. The Reminder is that of the Family Meeting alone. A Parents' Meeting that is under way, or was held that day, neither stops it nor moves it: a Reminder that did not come would tell a Child why.
- **No numbers and no list about a child.** The page has the same parts and words as that of the Family Meeting, and one sentence more: "Write it so that your child could read it one day."
- **No Agent, that of a Parent included**, and no tool of the MCP server.
- **The Backup has it**, as it has everything, and whoever has the key to it can read it. The test deployment and previews have one made-up Parents' Meeting.

What this cannot do: whoever holds the device of a Parent who is signed in can press the button, as they can open Health or the Activity there. The page says so, and to sign out first. A child who reads the public code of the app knows that Parents' Meetings can be held, and not whether there is one. The browser remembers that somebody opened the address. And the Parents sit in one room for an hour.
