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
- **A Child changes no Visit alone.** A Visit is what a doctor said and when to come back, so a Child's new Visit, change and delete each wait as a Proposal, and a Parent sees old and new beside "Approve". A Child asks about one Visit once at a time: of two asks, the first one approved would end the other, and what was typed for it. An app that was open before there were Visits is refused what such a Proposal is about, so nobody approves one there unseen.
- **A Visit is only called a Visit.** Its note is free text, and who it is with can say as much. So neither goes into a summary, the Activity, a log or an error, and nor does whether it was a doctor or a dentist. The Health page shows with whom and when, and not the note, which only the page of Visits and a Parent's Proposal show.
- **A note that is not saved is kept in memory.** It waits while the Member looks at another page of the app, and is never written to the device. The app asks before a sign-out, a reload or a closed tab would lose it, and after a sign-out it is gone, in every tab. A phone that ends the app in the background does not ask.
- **Nothing stays on a shared device.** No health value goes into an address, a page's title, the browser's history or its storage. Signing out takes the page away at once, and every other tab of the app, and a page that the back button brings back, loads anew.
- **An Alert stays in Health.** The pages of Health work out Baselines and Alerts on the device, from Observations that the Member looking may open (`convex/lib/healthRules.ts`), and nothing stores one. So Home, a count, a notification, the Activity and a page's title say nothing of an Alert, and a test fails when code outside Health works one out.
- **A removed Member's Health** stays in the database, and nobody can open it in the app.
- A new public Health function is added to the table in `convex/health.test.ts`, which calls it as every kind of caller. A new table is named in `convex/lib/healthAccess.ts` if it holds Health. A test fails until both are done.

## What this cannot do

A sign-out hides what is on the screen. It does not promise that the session has ended everywhere. The app removes the session from the device at once, and WorkOS ends its own when the browser reaches it. Two gaps stay. Signed out without a connection, the browser does not reach WorkOS, so "Sign in" may later open the app as the same Member without asking. And another tab that is renewing its session at that very moment can write it back to the device, because AuthKit does not tell its other tabs of a sign-out: that tab then opens as the same Member again if WorkOS still accepts the session.

A Parent's Health is private from the other Parent in the app, not from the person who runs the deployment. Whoever can open the Convex dashboard can read every table, and whoever holds a key of the Backups can read every Backup, also of a record deleted in the last 30 nights. Encrypting the fields would not change that, because the same person holds the key.
