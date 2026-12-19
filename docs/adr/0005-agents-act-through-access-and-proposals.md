---
status: accepted
---

# Agents act through Access and Proposals

An Agent acts for one Member and never sees more than that Member may. On top of that, a Parent sets the Agent's Access in each Area: Off, See, Suggest or Act. At Suggest, every change waits as a Proposal until either Parent approves or declines it. At Act, an Agent makes changes that can be undone. Whatever its Access, an Agent's deleting, assigning a Chore, changing a Reward, adding an Event for someone else and messaging a Child beyond a Reminder always wait as a Proposal. The Family Agent sees only what is Shared with every Member; the Parents set its Access and decide its Proposals. The same rules hold in the app, over the API and through the MCP server, because the backend enforces them, not a client.

## Considered options

- **Token scopes only** (read or write per Area, as most planners do). They cannot express "may propose, but a Parent decides".
- **One level per Area and nothing else.** It cannot tell adding an Event for yourself from adding one for a Child, which the Family wants treated differently; hence the fixed list of changes that are always Proposals.

## Consequences

Every write in the backend names its Area and checks the caller's Access and the fixed Proposal list, and the Parents' queue of Proposals is part of the product from slice 2. The four levels come from the open source project family-os, which also keeps "At once" to changes that can be undone.
