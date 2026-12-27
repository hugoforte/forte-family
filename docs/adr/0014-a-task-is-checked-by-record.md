---
status: accepted
---

# A Task is checked by record

Outside Health and the Calendar, Access decides what a Member may do, and a record is Shared. In Tasks, Access is half the question. Each Task says who sees it: its Owner only, the Parents, or everyone. A present for the other Parent, and a matter that the Children need not read, then fit in the same list as "Water the plants". A new Task starts at everyone, as records outside Health do.

A Child's Task that is shown to its Owner only is seen by the Parents too. A Parent's is seen by nobody else, and the app gives no sign of it.

## Consequences

- **Two questions, one door.** `convex/lib/taskAccess.ts` asks for Access to Tasks and whether this Member may see this Task, and is the only code that gives one out. `convex/lib/tasks.ts` is the only code that writes one, and opens it through the door first. A word for who sees it that the code does not know, or none, shows the Task to its Owner alone.
- **One answer for no.** A Task that a Member may not see, one that is gone and one that never was give the same refusal. A wrong version or a wrong value is only told to someone who sees the Task.
- **A list reads nothing that it may not show.** It is put together from Tasks given to the Member, their own, those shown to them and, for a Parent, a Child's. So its length, its order and its "more" say nothing of the rest, and a change to a hidden Task does not even make a list read again. The limit on open Tasks is each Owner's own, because one for the whole Family would tell how many the others keep.
- **Whoever is given a Task can see it.** A change that would take it from their sight, or give it to someone who cannot see it, is refused and says what to change instead.
- **The Owner says who sees a Task**, and a Parent does for a Child's. Every other change to a Task that a Parent sees is theirs to make, because two people run one home.
- **A Child does alone what is their own part:** they add a Task for themselves or for Anyone, change or delete one that they added and that nobody else was given, and tick one given to them or to Anyone. The rest waits as a Proposal. Its summary says each thing that changes, titles too, because a Child sees no Task that the Parents do not.
- **Giving a Task to someone else** joins the changes of [ADR-0005](0005-agents-act-through-access-and-proposals.md) that an Agent never makes alone, next to assigning a Chore.
- **No Agent reads a Task**, whatever its Access, and the MCP server has no tool for Tasks. What an Agent reads leaves the Family for good, so a later decision has to say what may go.
- **The Activity has a line, with the title,** when a Task is given to someone else or deleted. It has none for a tick or a change, and none at all for a Task that only its Owner sees, because both Parents read it.
- **A Task that goes out of someone's sight** declines what they asked for about it. A yes could no longer be carried out, and would show the other Parent that the Task is still there.
- **A tick is no version.** Two people who tick at once leave one done Task, and a form that is open on it can still be saved. A form is refused when what it holds was changed since.
- **A Member who leaves** takes their Private Tasks along: nobody can see one from that moment, and the rows are deleted, some at a time. What they shared belongs to the Parent who removes them, and what they were given is Anyone's. That Parent is told how many Private Tasks go with a Child, and about a Parent only that such Tasks go "if there are any".
- **No title or note goes into a log or an error.** Convex writes the whole value into its log when an argument or a return value does not match its validator. So a public function takes ids and plain words, a change takes its arguments unchecked and the code parses them, and none declares `returns`.

What this cannot do:

- **It takes nothing back that was seen.** A Task that was shown to everyone and then became Private leaves the lists, with no word of why. Whoever knew it can guess, and lines and Proposals from before keep its old title.
- **It guards the app, not the deployment.** Whoever runs it can read each Task in the Convex dashboard, and so can whoever holds a key to the Backups.
