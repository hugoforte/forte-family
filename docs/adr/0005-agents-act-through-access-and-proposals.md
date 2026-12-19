---
status: accepted
---

# Agents act through Access and Proposals

An Agent acts for one Member and never sees more than that Member may. On top of that, a Parent sets the Agent's Access in each Area: Off, See, Suggest or Act. At Suggest, a change waits as a Proposal until either Parent approves or declines it. A Child's own changes in some Areas work the same way. The Family Agent sees only what every Member shares. The same rules hold in the app, over the API and through the MCP server, because they are enforced in the backend, not in a client.

## Considered options

- **Token scopes only** (read or write per Area, as most planners do). They cannot express "may propose, but a Parent decides", which is what the Family wants for assigning Chores, changing Rewards and adding Events for others.

## Consequences

Every write in the backend names its Area and checks the caller's Access, and the Parent's queue of Proposals is part of the product from slice 2. The idea of the four levels comes from the open source project family-os.
