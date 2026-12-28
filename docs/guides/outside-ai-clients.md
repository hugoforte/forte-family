# Outside AI clients

How an AI client outside ForteFamily (a chat app or a coding agent that speaks MCP) signs in as a Member and acts as that Member's Agent. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0003](../adr/0003-workos-authkit-for-sign-in.md) and [ADR-0005](../adr/0005-agents-act-through-access-and-proposals.md).

## How it works

- Each deployment serves an MCP server at `https://<deployment>.convex.site/mcp`; production is reached at the app's own domain, `https://<production domain>/mcp`, which Vercel forwards to it (`vercel.json`, step 3). The MCP URL is that public one; its metadata stays at `https://<deployment>.convex.site/.well-known/oauth-protected-resource/mcp`, since Vercel does not forward `/.well-known` paths. One POST per JSON-RPC message, a JSON answer, no sessions and no server-sent events. It answers programs only: a request from a web page (one with an `Origin` header) is refused.
- The client signs in over OAuth through the Family's AuthKit, as a Member. AuthKit gives it an access token for that URL, valid for a few minutes, and a refresh token to get the next one. The refresh token lives as long as the Member's consent, so stop a client as "Stop a client" says.
- The endpoint checks the token against AuthKit's keys, its issuer, its audience (the MCP URL, or the deployment's own `/mcp` URL) and its expiry, and refuses one issued to an autonomous AI agent rather than a person.
- The sign-in must already be linked to a Member, which happens the first time that person signs in to the Family's app. Until then the endpoint says to sign in to the app once.
- The client then acts as **that Member's Agent**: it never has more Access than its Member, and Agents start with Off in every Area until a Parent changes it on the Access page. With Off everywhere it learns nothing but whose Agent it is. At Suggest, and for the fixed list of changes such as deleting, its changes wait as Proposals for a Parent.
- Only the MCP endpoint accepts these tokens. The app's backend functions accept only the app's own sign-in (`convex/auth.config.ts`), so an Agent's token opens nothing but the MCP tools.
- Without the setup below the endpoint answers 404. Preview deployments stay that way, since each has its own URL.

### Tools

| Tool | What it gives |
|---|---|
| `who_am_i` | Whose Agent the client is, and its Access in every Area |
| `list_members` | The Members' names and whether each is a Parent or a Child (once the Agent has Access to some Area) |
| `my_proposals` | The Agent's newest Proposals and how they were decided, in the Areas it may still see |
| `list_chores` | The Chores to do and those waiting for a Parent: who each is for, its Points, when it is due and in which time zone (See or more in Chores and Rewards) |
| `add_chore` | Adds a Chore (title, points, and optionally for, due, repeats, timeZone). It waits as a Proposal at Suggest, when it is for a Child, and always from a Child's Agent |
| `mark_chore_done` | Marks one of the Child's own Chores done, for a Child's Agent only; a Parent then confirms it in the app |
| `list_rewards` | The Rewards, cheapest first, with any Allowance |
| `add_reward`, `change_reward` | Ask for a new Reward or a change to one; both always wait as Proposals, and a change that changes nothing makes none |
| `buy_reward` | Buys a Reward with the Child's own Points, for a Child's Agent only, at the version `list_rewards` gave, so a Reward changed since is not bought; a Parent then gives it |
| `points` | Every Child's Points, and with `child`, that Child's newest Points history |
| `list_workouts` | The newest Workouts of one Member or the whole Family, 30 at a time, with their Exercises and Sets; weights in kilograms, times in seconds, distances in meters (See or more in Training) |
| `get_program` | The Program a Member follows, such as StrongLifts 5×5, and its next workout: each Exercise's Sets, reps and weight in kilograms, with warm-ups |
| `find_exercises` | Exercises whose name holds every word of a query, the Family's own first, with the id `log_workout` needs and what a Set of each records |
| `log_workout` | Logs a Workout for the Agent's own Member, or for another Member. One for someone else waits as a Proposal from a Child's Agent, and every change waits at Suggest. Given the `program` workout from `get_program`, the Program moves on from it. One with the same start and the same Exercises and Sets as a Workout of that Member, without any Set also the same title, is not logged again, so a call that comes twice does no harm |
| `change_workout` | Changes the fields given of a Workout, at the version `list_workouts` gave; `exercises` replaces them all, and a change that changes nothing makes none. A Parent can put the Workout back as it was from the Activity until a Member changes it |
| `delete_workout` | Asks to delete a Workout; it always waits as a Proposal |
| `add_exercise` | Adds an Exercise the catalog lacks, for the whole Family; from a Child's Agent it waits as a Proposal |
| `get_shopping_list` | What is to buy with its amount, and what somebody got in the last day (See or more in Food) |
| `add_to_shopping_list` | Puts all that one sentence names on the Shopping List, up to 40 Items in a call, and says of each what became of it. What is there already stays as it is, but for an Item without an amount: it gets the one that was said, where whoever the Agent is for may change that Item. What somebody got or took off since comes on the list again. It waits as a Proposal at Suggest only, and the yes to that changes no Item that is there by then |
| `get_meal_plan` | The Meals of up to 14 days, a week when nothing is said, and the Members' Wishes |
| `plan_meal` | Plans one Meal where none is: a Recipe by its name, leftovers, eating out or other words. From a Child's Agent it waits. Where a Meal is planned it changes nothing and says what is there; with that name in `insteadOf` it asks a Parent for the change |
| `find_recipes` | Recipes with all words of a query in the name or the Ingredients, by name, at most 20 |
| `get_recipe` | One Recipe with its Ingredients and steps |
| `add_recipe` | Saves a Recipe from text. It takes no link. It waits as a Proposal at Suggest only |
| `add_agenda_item` | Puts one thing to talk about on the agenda of the Family Meeting, for everyone to read. It waits as a Proposal at Suggest only, and says nothing of what is there |

Every tool that takes arguments describes them in its input schema. Each later slice adds the tools of its Area, behind the same Access checks. No tool reaches Health, and the backend refuses an Agent there even at Act ([ADR-0012](../adr/0012-health-is-checked-by-record.md)). The one tool for Meetings writes and reads nothing: no tool tells an Agent what is on the agenda, that there is a Meeting, or what was said in one ([ADR-0024](../adr/0024-an-agent-writes-on-the-agenda-and-learns-nothing-from-it.md)).

### How much an Agent may do

- **All tools of an Agent share one daily budget:** 30 calls in a minute and 400 on a day, for the Agent of each Member.
- **All Agents of the Family share one more:** how much they look up on a day, which is far more than a day of talking takes. What a call looks up counts, so a question about a year of Workouts takes more of it than one about milk.
- A day ends at midnight UTC. An Agent that meets a limit says that nothing was done and when it works again, and the pages work on for everybody. The Access page tells a Parent whose Agent met one, until the day is over.
- Ask that Agent what it was doing: it may have gone in circles. To stop it for longer than the day, set it to Off in every Area on the Access page. It then takes nothing any more from what all Agents share.

### Food for an Agent

- **A Parent turns it on:** on the Access page, set the Agent to See, Suggest or Act in Food. An Agent that had a level there before Agents had tools for Food says "Chosen before Agents had tools for Food, so it counts as Off", with a button to let it have that level now. Until then each tool answers "No Access to Food".
- **A client that was connected before may not show the tools.** Many read the list of tools once: start a new conversation, or have the client refresh its connector.
- **Then say it:** "Put milk and two lemons on the list", "What is for dinner this week?", "Plan tacos for Thursday", "Save this as a Recipe". The Agent says what it did, and what waits for a Parent or was there already.
- **What it put there says so**, "Sam's Agent", on the list, on the plan and in the Activity. When 10 Items or more of the same Agent came there with no gap of more than 10 minutes, in one call or in several, the Shopping List offers to take them all off again, for a day. That also takes those that somebody changed since, or that Meals on the plan need. Fewer than 10 a person takes off one by one.
- **It puts at most** 150 Items, 42 Meals and 20 Recipes there on one day (UTC), for the Agent of each Member. The limits of all tools come on top.
- **A Recipe from a web page can hold sentences that are meant for the AI and not for the cook.** The tools tell the Agent that they are data, but no such label is certain ([ADR-0022](../adr/0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)). Suggest is the level where a Parent looks at each change first.
- **Forte Family does not check for allergies.** Read the package, also when an Agent says that something is free from it.

### The agenda of the Family Meeting for an Agent

- **A Parent turns it on:** on the Access page, set the Agent of a Member to Suggest or Act in Meetings. At See it does nothing there. A level from before there was this tool counts as Off, as in Food, with the same button. The Family Agent has no tool, whatever its level.
- **Then say it:** "Put the summer holiday on the agenda for the Family Meeting." The Agent should first show you the text, and say that everyone will read it. It may forget that: with Suggest a Parent reads the text first.
- **Everyone in the Family reads what it puts there**, Children too. The app says "An Agent put this on the agenda", and not whose. If you are the only one with an Agent, the others know. What the Parents should read first, write in the app.
- **It tells you nothing of the agenda or of a Meeting.** Ask it what is on the agenda, when the Meeting is or what you decided: it does not know. It cannot change what it put there, or take it off. You can, in the app.
- **It puts at most 20 things there in 7 days**, for the Agent of each Member. What waits for a Parent and what it sent twice count too. At most 30 of them wait there, and at Suggest at most 30 wait for a Parent: one more takes the place of the oldest. One that you change or give to the Parents is yours from then on, and takes one of your own 30 places.
- **When an Agent put too much there:** from 5 on, the page of the agenda takes all of them off in one go. A Parent takes off those of every Agent, and a Member those of their own. One whose words the Member changed stays, and goes one by one.
- **When an Agent put something bad there:** a Parent takes that one out of the Meeting, and can delete it then. The app does not say whose Agent it was, also not to a Parent. To stop it, set every Agent to Off in Meetings on the Access page, or to Suggest: then a Parent reads each thing first, and whose Agent sent it.

## Set it up for a deployment

1. In the WorkOS dashboard, for the environment the deployment's AuthKit application is in, open _Connect_, then _Configuration_:
   - Turn on **Client ID Metadata Document**, which current MCP clients use to register.
   - Turn on **Dynamic Client Registration** too, for older clients.
   - Add the deployment's MCP URL, `https://<deployment>.convex.site/mcp`, as a **Resource Indicator**, and `https://<production domain>/mcp` too when the app forwards it (step 3). Make neither the default, which would give the app's own sign-in tokens that audience.
2. Note the environment's AuthKit domain (such as `example-family.authkit.app`, shown under _Domains_) and set it on the deployment:

   ```sh
   npx convex env set WORKOS_AUTHKIT_DOMAIN example-family.authkit.app --deployment <production deployment name>
   ```

3. To serve it at the app's own domain, on production only:
   - In `vercel.json`, the `/mcp` rewrite names the production host and the deployment's `https://<deployment>.convex.site/mcp`. A Family deploying its own copy changes both.
   - With the app's MCP URL already a Resource Indicator (step 1) and the rewrite deployed, check that a POST to `https://<production domain>/mcp` answers 401, then tell the deployment its public origin:

     ```sh
     npx convex env set MCP_PUBLIC_ORIGIN https://<production domain> --deployment <production deployment name>
     ```

   - Tokens for either URL keep working, but a client added with the deployment's URL now finds the app's URL in the metadata and stops: remove it and add it again with `https://<production domain>/mcp`.
4. Check: `https://<deployment>.convex.site/.well-known/oauth-protected-resource/mcp` names the MCP URL and the AuthKit domain.

## Connect a client

The page "Your Agent", under More, has the steps for a Parent, with the address to copy. It calls a client an AI assistant.

- **What it says of the Agent** comes from the backend's rules at that moment (`convex/yourAgent.ts`). Its sentences are in `convex/lib/agentTalk.ts`, one or more for each tool, and `convex/yourAgent.test.ts` fails for a tool that has none or a sentence that does not do what the page says.
- **The names of a client's menus** are in `src/lib/assistants.ts`, with the month in which somebody read the help pages. They change without notice. Read the pages again now and then, and change that month with them.

| Client | Read for the page | Tried with ForteFamily |
|---|---|---|
| Claude | [Its help page](https://support.claude.com/en/articles/11175166), December 2026 | Yes. The first tries failed after the sign-in page. To remove it and add it again worked, and nobody found out why |
| ChatGPT | [Its help page](https://help.openai.com/en/articles/12584461), December 2026 | No. That page names only the plans Business, Enterprise and Edu, and only ChatGPT on the web |
| Gemini | [Its help page](https://support.google.com/gemini/answer/17209137), December 2026 | No. Google offers it only in the US and in English, from 18 years on, with a personal account and with History on |

For any other client: sign in to the Family's app once as the Member the client should act for, if that has not happened yet. Then add a custom connector, or remote MCP server, with the MCP URL. The client opens the Family's sign-in page; sign in as that Member. A Parent then sets that Member's Agent's Access on the Access page; until then `who_am_i` shows Off everywhere.

## Stop a client

- A Parent sets the Member's Agent to Off in every Area: every client of that Member then learns nothing but whose Agent it is. This stops all of that Member's clients, not one.
- To stop one client, the Member removes it in the client itself, and its access ends when its token expires, within minutes. Revoking the consent in WorkOS also ends its refresh token.
- Removing the Member stops all their clients at once. Resetting their sign-in does not: their next sign-in to the app links the same sign-in again, and a client whose token has not expired works again. Set their Agent to Off instead.
