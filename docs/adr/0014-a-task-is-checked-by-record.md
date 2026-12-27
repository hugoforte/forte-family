---
status: accepted
---

# A Task is checked by record

Outside Health and the Calendar, Access decides what a Member may do, and a record is Shared. In Tasks, Access is half the question. Each Task says who sees it: its Owner only, the Parents, or everyone. A present for the other Parent, and a matter that the Children need not read, then fit in the same list as "Water the plants". A new Task starts at everyone, as records outside Health do.

A Child's Task that is shown to its Owner only is seen by the Parents too. A Parent's is seen by nobody else, and the app gives no sign of it.

## Consequences

- **Two questions, one door.** `convex/lib/taskAccess.ts` asks for Access to Tasks and whether this Member may see this Task, and is the only code that gives one out. `convex/lib/tasks.ts`, and `convex/lib/projects.ts` for a Project, are the only code that writes one, and open it through the door first. A word for who sees it that the code does not know, or none, shows the Task to its Owner alone.
- **One answer for no.** A Task that a Member may not see, one that is gone and one that never was give the same refusal. A wrong version or a wrong value is only told to someone who sees the Task.
- **A list reads nothing that it may not show.** It is put together from Tasks given to the Member, their own, those shown to them and, for a Parent, a Child's. So its length, its order and its "more" say nothing of the rest, and a change to a hidden Task does not even make a list read again. The limit on open Tasks is each Owner's own, because one for the whole Family would tell how many the others keep.
- **Whoever is given a Task can see it.** A change that would take it from their sight, or give it to someone who cannot see it, is refused and says what to change instead.
- **The Owner says who sees a Task**, and a Parent does for a Child's. Every other change to a Task that a Parent sees is theirs to make, because two people run one home.
- **A Child does alone what is their own part:** they add a Task for themselves or for Anyone, change or delete one that they added and that nobody else was given, and tick one given to them or to Anyone. The rest waits as a Proposal. Its summary says each thing that changes, titles too, because a Child sees no Task that the Parents do not.
- **Giving a Task to someone else** joins the changes of [ADR-0005](0005-agents-act-through-access-and-proposals.md) that an Agent never makes alone, next to assigning a Chore.
- **A Task in a Project is seen by whoever sees the Project**, and says nothing of its own about it. A choice on both would let "3 of 9 done" give away a Task that somebody may not see, and would leave a Task behind when the Project becomes Private. So a Project that more or fewer people see takes all its Tasks along at once.
- **Nobody shows a Task to more people without knowing.** A Task that goes into a Project says who the caller was told would see it there. When the Project is shown to others by then, the change is refused and nothing moves. Whoever shows a whole Project to others says how many Tasks they were told go along, and any other number refuses it: a Task that somebody added a moment ago is in no question yet. To move one where other people see it, or to take it out of its Project, is to say who sees it, so it is the Owner's to do, and a Parent's for a Child's.
- **A Project that fewer people see takes from nobody what they added.** The Tasks of someone who no longer sees it leave it and stay theirs, with their notes, subtasks and ticks, in no section. They see them, and the Parents, who all saw them before. The question before it says how many leave and whose they are. A Proposal that waits on one is declined. The other Tasks stay, and what was given to someone who no longer sees them is Anyone's. So nobody has a Task that they cannot see.
- **A Parent whose Tasks left a Project reads so in the Activity**, without the name of the Project or a word on whether it is still there. A Child reads no Activity: their own list is what says it.
- **A Child does alone what is their own Project:** they add, change and finish it. To delete it, or to change who sees it, waits as a Proposal once it holds a Task of someone else, done ones too.
- **A deleted Project takes all its Tasks along**, and only the Backup brings them back. The one who deletes it says how many Tasks they were told of, and any other number refuses it. The Tasks are deleted right after, some at a time, because Convex limits what one change may write; until then nobody sees one, because a Task whose Project is gone is seen by nobody. To finish a Project is the usual end: it leaves the lists with its Tasks, and opens again as it was.
- **The counts of a Project are kept in it**, by the same code that writes a Task, because a list of Projects cannot read every Task to count them.
- **No Agent reads a Task**, whatever its Access, and the MCP server has no tool for Tasks. What an Agent reads leaves the Family for good, so a later decision has to say what may go.
- **The Activity has a line, with the title,** when a Task is given to someone else or deleted. It has none for a tick or a change, and none at all for a Task that only its Owner sees, because both Parents read it.
- **A Task that goes out of someone's sight** declines what they asked for about it. A yes could no longer be carried out, and would show the other Parent that the Task is still there.
- **A tick is no version.** Two people who tick at once leave one done Task, and a form that is open on it can still be saved. A form is refused when what it holds was changed since.
- **A Member who leaves** takes their Private Tasks and Projects along, a Project with every Task that they added to it: nobody can see one from that moment, and the rows are deleted, some at a time. What the Parents added to a Child's Private Project leaves it first and stays theirs, as above. What they shared belongs to the Parent who removes them, and what they were given is Anyone's. With thousands of Tasks this takes more than one run, so that nobody has too much to be removed: the Member is gone at once, and what waits has no Owner for a moment and is seen by nobody new. That Parent is told how many Private Tasks and Projects go with a Child, and about a Parent only that such go "if there are any".
- **No title or note goes into a log or an error.** Convex writes the whole value into its log when an argument or a return value does not match its validator. So a public function takes ids and plain words, a change takes its arguments unchecked and the code parses them, and none declares `returns`.

What this cannot do:

- **It takes nothing back that was seen.** A Task that was shown to everyone and then became Private leaves the lists, with no word of why. Whoever knew it can guess, and lines and Proposals from before keep its old title.
- **It guards the app, not the deployment.** Whoever runs it can read each Task in the Convex dashboard, and so can whoever holds a key to the Backups.
