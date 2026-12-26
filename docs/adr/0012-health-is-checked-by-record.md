---
status: accepted
---

# Health is checked by record

In every other Area, Access decides what a Member may do, and a record there is Shared. In Health, Access is half the question: a function also asks whether the caller may open this one Member's Health. A Member may open their own, and a Parent may open a Child's ([ADR-0010](0010-parents-see-their-childrens-health.md)). A Parent may not open the other Parent's. One module, `convex/lib/healthAccess.ts`, answers both questions, and it is the only code that reads or writes a Health table.

No Agent opens Health, whatever its Access, until a later decision says which records may go to an AI client: what an Agent reads leaves the Family for good.

This narrows one line of [ADR-0005](0005-agents-act-through-access-and-proposals.md), "every change waits as a Proposal until either Parent approves or declines it": a Proposal about a Parent's own Private Health record is decided by that Parent alone, and the other Parent does not see that it exists. All other lines of ADR-0005 stay as they are.

## Consequences

- **One answer for no.** A record that is someone else's, that is gone or that never was gives the same refusal. A version conflict or a wrong value is only told to someone who may open the record.
- **Values stay in Health.** No value, and no time of a record, goes into the Activity, a Proposal's summary, a notification, a log or an error. A Child's change leaves a line in the Activity with its kind. A Parent's own change leaves none, because both Parents read the Activity.
- **Convex checks no health value.** Convex writes the whole value into the log when an argument, a return value or a document does not match its validator. So a public Health function that changes something takes its arguments unchecked and parses them itself, with refusals that never repeat what was sent, and one that reads declares no `returns`. A change to a Health table's schema must fit every row there is, because a refused row is printed in the build log of the deploy.
- **A decided Proposal keeps no value.** The arguments of a Health Proposal are emptied when it is decided, which removing its Member also does, and when the record it is about changes or goes. One that waits holds what was typed until then, however long. `health.proposed` shows it, and the record it is about, to whoever may open that record and to nobody else.
- **A Child deletes nothing alone.** A Child adds and changes their own Observations at once, and their delete waits as a Proposal, so that a Parent sees what goes. The Proposals page offers a Parent "Approve" on a Health Proposal only beside the record it is about, which it asks for when the Parent opens the Proposal. A Proposal is about one record at one version, so what the Parent saw is what they approve. The app says with the approval that it showed the record, and the backend refuses one without that, because a page that was open before the app could show it offers "Approve" on the summary alone. This is the app's word, not a proof: it guards against an old page, not against a Parent who writes their own requests. While a Child's delete waits, a second ask for the same record is refused.
- **Nothing stays on a shared device.** No health value goes into an address, a page's title, the browser's history or its storage. Signing out takes the page away at once, and every other tab of the app, and a page that the back button brings back, loads anew.
- **A sign-out holds, also when WorkOS does not hear of it.** After one, the next "Sign in" on the device asks AuthKit for a new sign-in, and the app refuses a session whose Member signed in no later than the one who signed out, also when another tab writes it back. The two times compared are WorkOS's, never the device's. The sign-in page ends the old session at WorkOS once there is a connection, and "Sign in" waits for that, three seconds at most: while that session is open, AuthKit asks its Member to sign in again, and not whoever is next. For this the browser keeps when that Member had signed in, and the session's id until WorkOS has been told, and nothing that says who it was. The app never goes to AuthKit without a tap (`src/lib/endedSession.ts`).
- **An Alert stays in Health.** The pages of Health work out Baselines and Alerts on the device, from Observations that the Member looking may open (`convex/lib/healthRules.ts`), and nothing stores one. So Home, a count, a notification, the Activity and a page's title say nothing of an Alert, and a test fails when code outside Health works one out.
- **A removed Member's Health** stays in the database, and nobody can open it in the app.
- A new public Health function is added to the table in `convex/health.test.ts`, which calls it as every kind of caller. A new table is named in `convex/lib/healthAccess.ts` if it holds Health. A test fails until both are done.

## What this cannot do

A sign-out holds on its device, and only there: a Member who is signed in on another device, or in an outside AI client, stays signed in there. It rests on what the browser keeps for the app. Where storage is full, a sign-out without a connection may leave "Sign in" opening the app as the same Member until WorkOS hears of it. And a session is let in when it is not clear whether it ended, because a Member who cannot get in at all is worse.

A Parent's Health is private from the other Parent in the app, not from the person who runs the deployment. Whoever can open the Convex dashboard can read every table, and whoever holds a key of the Backups can read every Backup, also of a record deleted in the last 30 nights. Encrypting the fields would not change that, because the same person holds the key.
