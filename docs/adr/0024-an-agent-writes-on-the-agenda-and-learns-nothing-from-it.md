---
status: accepted
---

# An Agent writes on the agenda and learns nothing from it

"Put the summer holiday on the agenda for Sunday" is said in the car, to the assistant on the phone. So an Agent can do that. But what an Agent reads leaves the Family: it goes to the company whose assistant it is. And the agenda of a Family has what hurts, who asked for a talk, and that the Parents talk about a child. So an Agent puts something there, and gets nothing back that depends on what is there.

There is one tool, `add_agenda_item`, with one argument, the text. It answers that the thing is on the agenda, or that it waits for a Parent.

| | Off or See | Suggest | Act, a Parent's Agent | Act, a Child's Agent |
|---|---|---|---|---|
| "Put this on the agenda" | no | waits | done | done |
| Anything else in Meetings | no tool | no tool | no tool | no tool |

A Child's Agent at Act does what the Child does at Act, and never more.

## Consequences

- **An answer or a refusal comes from what the same Agent sent, and from its Access.** It never says or shows that the agenda is full, that the same is there already, what became of an earlier one, when the next Meeting is, that one is under way, or that a Parents' Meeting was held. `convex/mcpMeetings.test.ts` has every sentence that the tool can say. It also calls each tool of the server in two Families that are alike, but that one has an agenda and Meetings: every answer and every error has to be the same. A new tool fails there until it is in the list. What a call takes of the daily budget is the same however much is there: an Agent can count how many calls fit into a day.
- **What an Agent puts there is for everyone.** It cannot write for the Parents first. An answer that says "the Parents alone" would be in the history of an assistant, which a Child may read on a shared tablet, and the Agent would choose who reads it. The tool refuses such an argument and does not drop it, or the Agent would say that it was kept from the others.
- **The person hears it before.** The description of the tool asks the Agent to show the exact text first, and to say that every Member reads it and that the app says that an Agent wrote it. That is a request to a model and no lock. Whoever wants to be sure sets the Agent to Suggest, or takes the thing off in the app.
- **The app says "An Agent put this on the agenda", and not whose.** In the other Areas it says "Sam's Agent". Here [ADR-0019](0019-who-wrote-an-agenda-item-stays-with-the-server.md) wins, because "Sam's Agent" is as good as "Sam". A Parent and a Child read the same, on the agenda, in the Meeting and later. Only whoever the Agent is for reads that it was theirs. The page says that others may guess it: where one Member alone has an Agent for Meetings, the mark is a name. The Access page tells a Parent so before they let one in. A Parent who wants to stop an Agent, and does not know which, sets all of them to Off in Meetings, or to Suggest, where each Proposal says whose Agent it is of. The page of the agenda says that beside the button that takes them off.
- **Nothing in the Activity says that an Agent put something there**, because each line has the name of whoever did it. At Suggest there is the line that each Proposal has, with whose Agent it was, as for a Child who asks.
- **The mark is the end of the key** that the server makes for each Agenda Item. So it goes along into the Meeting, into the past one and back to the agenda, and no row has a field that older code does not know. It stays when somebody changes the words, because the thing came from an Agent all the same.
- **A level that a Parent chose before there was a tool does not count**, as in Food ([ADR-0022](0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)), with the same table and the same button.
- **At Suggest a Parent reads the words, and is told that a yes shows them to everyone.** `my_proposals`, "My Proposals" and the Activity say only "Put something on the agenda of the Family Meeting", and how it was decided. The words are deleted from the Proposal with the answer. Whoever the Agent is for reads them while they wait, and can take the question back.
- **The Agent of each Member puts 20 things there in 7 days.** Each call counts that would have done something: also a repeat, and also what a Parent declined. With any other rule the refusal would say what is still there. Those 20 take none of the 30 places of the Member, and the Member takes none of the Agent's.
- **At most 30 of each Agent wait there**, as of each Member. One more takes the place of the oldest, without a word to anybody: a refusal would tell the Agent how many are left. Else the agenda of a Family that clears nothing would fill up in some months, and the page, which shows only so many, would leave out what a Child wrote. One whose words its Member changed never makes room.
- **The same words of the same Agent are there once while they are open for everyone**, and the answer is the same as for new ones. So a call that is sent again after a lost answer does no harm. Once the Family talked about it, or somebody took it off, the same words come again, or "it is on the agenda" would be untrue.
- **Five or more that Agents put there go in one go.** A Parent takes off all of them, and a Member those of their own Agent. It is the one case in which a Parent deletes what somebody else brought for everyone, and it holds for no word that a person wrote in the app: one that was changed since the Agent sent it stays, with its mark, and goes as one of a person does. Whoever the Agent is for reads that a Parent took something off, as in ADR-0019. The page does not sort them by Agent or by time: that would say which ones belong together.
- **The words are data.** A stranger's page can make an assistant write what it wants, and the Family then reads it at the table. The app makes no link of it, takes signs away that no screen shows, keeps it to one line of 500 characters, and the mark says where it came from.
- **When the Member is removed**, what their Agent put there stays, with the mark and without a trace of them. What waits for a Parent is declined.
- **No Agent reads, changes or takes off anything in Meetings, and the Family Agent does nothing there.** It gets its part by a decision of its own.

What this cannot do: the assistant knows what it was told, and so does the company behind it. That the call went through tells it that the Family has a Family Meeting, and nothing of it.
