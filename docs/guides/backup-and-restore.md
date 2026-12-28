# Backup and restore

How a Family's data is backed up every night, kept away from its deployment, and brought back. The words follow [GLOSSARY.md](../../GLOSSARY.md). The Convex free plan has no timed backups, so ForteFamily takes its own ([ADR-0002](../adr/0002-one-deployment-per-family-on-convex.md)). The scripts work with Convex Cloud; a self-hosted Convex backend is not supported yet.

## How it works

- Every night a GitHub Actions workflow exports the production Convex deployment with `npx convex export --include-file-storage`: every table and every stored file.
- The export is encrypted with [age](https://age-encryption.org) to every public key in a `recipients.txt`, and only the encrypted file leaves the runner.
- The files are the Lab Reports and Body Scans of Health. The app keeps at most 15 MB of them, because every Backup reads them all and counts toward the 1 GB of file traffic that Convex's free plan gives a month: 31 nights of 15 MB are 465 MB. The rest is for opening reports, a Backup by hand, a restore drill and the previews, which all count too. Past the 1 GB, Convex may refuse every change in the app until the next month. A PDF or a photo hardly gets smaller in the export, so a full Family adds about 15 MB to each Backup.
- It is kept as a GitHub release in a **private backups repository**, tagged `backup-YYYY-MM-DD-HHMMSS` (UTC). Each release holds two files:
  - `forte-family-<tag>.zip.age`: the encrypted export, at most 2 GiB (GitHub's limit for a release file).
  - `forte-family-<tag>.manifest.json`: unencrypted, so it names nothing from inside the export: the deployment it came from (such as `prod:happy-otter-123`), the app repository and commit that took it, and the encrypted file's size and SHA-256, which the restore checks.
- Once GitHub shows both files at their full size, and its release list shows the new Backup as the newest complete one, Backups beyond the newest 30 are deleted. The list can lag a new release, so the run reads it up to 6 times, 5 seconds apart. If it still does not show the Backup, or shows a newer one from another run, the run fails without pruning; the new Backup is whole and recorded, and the next run prunes. The newest 30 are 30 nights, unless Backups are also run by hand, since every run makes one. A release that did not upload whole is deleted instead; if even that fails, it is never picked for a restore and the next run deletes it.
- Only production is uploaded: `backup.mjs` refuses a deployment whose `ALLOW_DEMO_SEED` is `true`, which dev and previews have (see "Deploy your own" in [ci-and-deploy.md](ci-and-deploy.md)), and the nightly run refuses a deploy key that is not a production key. A dev Backup can never become the newest Backup or push the real ones out.
- A run that fails or hits its time limit opens an issue in the backups repository titled `Nightly backup failed: YYYY-MM-DD`, or comments on the one already open. A run that never starts (no Actions minutes left, or the called workflow missing) opens none; GitHub only emails about it. The warning below covers that case.

### When Backups stop

Once a Backup is uploaded and checked whole, and before old ones are pruned, the run records the time on the deployment itself (`backups:record`, by the deployment's own clock). Every Parent then sees a warning at the top of every page when the newest Backup is more than 36 hours old (judged by the Parent's device clock), or when none has been recorded. An open tab checks again every minute and when it comes back into view. The warning lives in the deployment, not where the Backups run, so it shows whatever stopped them: a failing run, a run that never starts, a machine that is off or a token that expired. Dev and preview deployments (`ALLOW_DEMO_SEED` is `true`) are not backed up and show no warning.

The time is recorded only by scripts that have `backups:record`, against a deployment that has it:

- **After deploying the warning for the first time**, the warning shows "No Backup … has been recorded yet" until the next nightly run. Run the Backup once by hand to record one at once. Anything that runs older scripts (a workflow pinned to an older commit, a machine with an old checkout) never records, so move it to a commit that has `backups:record`.
- **Production must be at least as new as the scripts.** If production lacks `backups:record` (a failed deploy, or a restore that deployed an older commit), the run uploads the Backup, checks it, then fails with "the step after the upload failed, so nothing was pruned". That Backup is whole; deploy `main` again and the next run records.
- **After a restore**, the deployment holds the time recorded before that Backup was taken, or none for a Backup older than the warning. Step 4 of "Restore" records a fresh one.

### Why two repositories

The work is done by the reusable workflow [`.github/workflows/backup.yml`](../../.github/workflows/backup.yml) in this repository, which never runs here. The private backups repository calls it on a schedule and holds the three things that must stay private: the production deploy key (secret `CONVEX_DEPLOY_KEY`), the recipients and the releases. A called workflow runs in its caller's context, so the deploy key and the token that writes releases exist only in runs the backups repository starts. Code in a pull request to this repository never runs with them.

The caller runs this repository's `main`, which is what production runs, so the export is taken with the same Convex version and schema as production. That also means the key is as safe as what merges to `main`. The job installs only the app's runtime packages, with no install scripts. To review each change before it runs with the key, pin `uses:` and `app-ref` to the same commit and move both by pull request in the backups repository.

## Set it up

For your own deployment, once production runs (step 6 of "Deploy your own" in [ci-and-deploy.md](ci-and-deploy.md)):

1. **Create a private repository** for the Backups, such as `<you>/forte-family-backups`.
2. **Add `recipients.txt`**: one age or SSH public key per line (`age1…`, `ssh-ed25519 …` or `ssh-rsa …`), and lines that are empty or start with `#`. age is strict: no space before a key and nothing after an `age1…` key (an SSH key may have a comment after it). List the SSH key of each machine you would restore from, and one age key kept somewhere safe away from all of them (`age-keygen` makes one). Anyone holding the private half of any key can read every Backup taken while it was listed, every Member's Health included ([ADR-0012](../adr/0012-health-is-checked-by-record.md)).
3. **Add the caller workflow** as `.github/workflows/nightly.yml`:

   ```yaml
   name: Nightly backup
   on:
     schedule:
       - cron: "23 2 * * *"
     workflow_dispatch:
   concurrency:
     group: nightly-backup
     cancel-in-progress: false
   permissions:
     contents: write # releases
     issues: write # a failed run opens an issue
   jobs:
     backup:
       uses: <you>/forte-family/.github/workflows/backup.yml@main
       with:
         app-repository: <you>/forte-family
         app-ref: main
       secrets:
         CONVEX_DEPLOY_KEY: ${{ secrets.CONVEX_DEPLOY_KEY }}
   ```

   `app-repository` and `app-ref` name the same copy and ref of ForteFamily as `uses:`; the workflow checks out its scripts from there. `keep` (default 30) and `recipients-file` (default `recipients.txt`) are optional inputs. Merge ForteFamily's `backup.yml` to `main` before this file, or every run fails to start.
4. **Add the deploy key** as the backups repository's `CONVEX_DEPLOY_KEY` secret. From a checkout of ForteFamily linked to your Convex project, this makes a production deploy key and stores it without ever showing it:

   ```sh
   npx convex deployment token create nightly-backup --prod | gh secret set CONVEX_DEPLOY_KEY --repo <you>/forte-family-backups
   ```

   A Convex deploy key can also deploy and change data, not only export it, so keep it in that repository alone.
5. **Run it once by hand** (`gh workflow run nightly.yml --repo <you>/forte-family-backups`), check the release, then run the drill below.

## Restore

Restoring takes two steps on purpose: the restore script fetches, checks and decrypts a Backup, and replacing a deployment's data is a separate command you run yourself. You need Node, `gh` logged in with read access to the backups repository, `age`, and the private half of one of the Backup's recipients. The commands work in bash and PowerShell.

1. From a checkout of ForteFamily, fetch and decrypt the newest complete Backup (or `--tag backup-YYYY-MM-DD-HHMMSS` for another):

   ```sh
   node scripts/backup/restore.mjs --repo <you>/forte-family-backups --identity $HOME/.ssh/id_ed25519 --out restore.zip
   ```

   It prints the deployment and the app commit the Backup came from. It refuses a file whose size or SHA-256 differs from its manifest, and a decrypted file that is not a ZIP file. With an SSH key that has a passphrase, age asks for it. The checkout's `.gitignore` keeps `*.zip` out of git.
2. Check out the commit the manifest names, so the deployment's schema matches the data, and deploy it if production runs something else. A commit whose `convex/schema.ts` has no `consentJobId` polls Connections without their Members' consent, one they disconnected after the Backup included. Before deploying such a commit, note the deployment's `CONNECTORS` and remove it (`npx convex env remove CONNECTORS --prod`), and set it back only once production runs a commit that has `consentJobId` again.
3. Import, replacing all data, then delete the decrypted file: it holds the Family's data unencrypted.

   ```sh
   npx convex import --replace-all --prod restore.zip
   ```

   `--replace-all` deletes every table the Backup does not hold. Anything written since the Backup is lost, and what was deleted since is there again, a Lab Report or a Body Scan with its file too: whoever deleted it has to delete it again.
4. Run a Backup by hand, so the deployment records a fresh time and Parents are not warned about the one the restored data holds.
5. Set the Reminders of Chores and of Doses again: a Backup holds the Reminders but not the scheduled jobs that send them. It prints how many open Chores it went through. Those of Doses are also set again by themselves, within an hour. Until then, or until this has run, none of them arrives. Reminders of Tasks need no jobs from the Backup, and are never sent when they are more than an hour late. The same command starts them from now on, so that nobody is told a second time of what was due in the hour before the restore. The Reminder of the Family Meeting needs no job either: none comes of a Meeting that has begun, and when one begins within the hour, the command takes it as told.

   ```sh
   npx convex run --prod push:resyncReminders
   ```

   A Backup also holds each device's push address and keys (`pushSubscriptions`), so restored devices keep their notifications.
6. Connections' sign-ins are sealed with `CONNECTOR_SEALING_KEY`, which a Backup does not hold. Restored onto a deployment with another key, each Connection asks its Member to connect again ([connectors.md](connectors.md)). With the same key, a Connection works only if its service has not rotated the sign-in since the Backup. Tonal may rotate it on any poll, so expect each Tonal Connection to ask its Member to disconnect and connect again after any restore. Before any of that, expect a restored Connection to be paused: nothing is polled until its Member taps **Resume** under **Training**, **Connections**, so one they disconnected after the Backup never comes back on its own ([connectors.md](connectors.md)).
7. Tell the Family to look at what they share of their Health. A share holds by a scheduled job, which a Backup does not hold and a stop cancels. So a share that was stopped after the Backup is on its Owner's list again, but opens nothing, and the list says that a restore ended it: the Owner shares it again or takes it off. On another deployment that is so for every share. In the same one, a share that nobody stopped goes on, unless its job, which gives the next one every 20 days, has done so since the Backup. A Child's Proposal to share that waited at the time of the Backup waits again, also when a Parent said yes since and the Child stopped it: decline each one, and the Child asks again if they still want it.
8. Look at whom each calendar is shown to. A Backup holds the copy of the Family's calendars and the choices of that night. So a calendar that was taken out of the app since is there again, and one that was shown to fewer Members since is shown to more again. Where its Connector is on, the next read brings its Events up to date.
9. Tell the Family to look at whom their Tasks and Projects are shown to. A Backup holds the Tasks, the Projects and the choices of that night, Private ones too. So a Task or a Project that was deleted since is there again, one that was done or finished since is open again (of a Task that repeats, the one that was open that night, and its next tick leaves out the days that passed), and one that became Private since is shown to whom it was shown before: a Project with every Task in it ([ADR-0014](../adr/0014-a-task-is-checked-by-record.md)). The same goes for a pasted list that a Parent took back since: its Tasks are there again, and the Parent takes it back again under **Tasks**, **Bring in a list**. The sections of a Project have the order of that night. So do the Project Templates: one that was deleted since is there again, and each says what it said then and is shown to whom it was shown.
10. Look at **Meetings** before you tell the Family that the app is back. What was on the agenda for everyone that night is for everyone again, also when whoever wrote it gave it to the Parents alone since, or a Parent took it out to talk about it first. What was taken off or deleted since is there again. What for the Parents first was is still for them alone ([ADR-0019](../adr/0019-who-wrote-an-agenda-item-stays-with-the-server.md)). **The words that the Family did not want to keep since that night are there again**, with the Tasks that were deleted with them, and so are a Meeting, a line and a Decision that somebody deleted since. A Parent opens each past Meeting that has some of it and does again what was done: "Keep no words of this" for the words and the Minutes of one thing, which asks again whether its Tasks stay, "Change a line" and "Delete this line" for a line or a Decision, and "Delete it for good" for a whole Meeting. A Meeting whose last change was in the 6 hours before the import is under way again, if nobody had ended it by that night, and is not among the past ones: a Parent takes the lead and deletes those things there, or ends it first. Then run a Backup by hand once more: each one since the import has those words too, and goes after the newest 30. What was talked about since waits on the agenda again, and what was written in those Meetings is gone, with the Tasks that came of it ([ADR-0021](../adr/0021-a-meeting-shows-what-every-member-may-see.md)). The same holds for the Parents' Meetings, which the Parents look through alone: open "For the Parents first", then "Parents' Meeting". They are for the Parents alone after the import too ([ADR-0023](../adr/0023-a-parents-meeting-is-not-there-for-a-child.md)). A Task of one that a Parent showed to everyone since that night is for the Parents alone again. Each of the two lists has the newest 100 Meetings, about two years of one each week. What was deleted in an older one since that night has to be deleted again in the Convex dashboard: the rows with its ID in `meetingLines`, and for the words of an Agenda Item, in its row in `meetingItems`, set `text` to an empty text and `isWordless` to true.
11. Tell the Family to look at their Notes. A Note that was deleted since that night is there again, and one that fewer people see since is shown to those of that night again, with the text of that night ([ADR-0025](../adr/0025-a-note-is-no-place-for-a-secret.md)). Whoever finds one deletes it again or chooses again who sees it, under **Notes**, also under "Not for everyone". A Parent looks at **Proposals** too: what a Child asked for in Notes and a Parent decided since waits there again, with its words. Decline each one that was declined. One that was approved needs its yes again, because what came of it is not in the Backup. A password that somebody took out of a Note since is in it again, and in each Backup from then on: take it out and change it where it is used. A Note that was deleted in the ten minutes before that Backup is on no list, and goes by itself with a look that the app takes each hour. As the last thing, run a Backup by hand once more, and wait two hours before it: from the import, and from the last Note that somebody deleted since. A deleted Note keeps its words for the ten minutes of its Undo, and until the look of the next hour if its timer is lost. The Backups before that one have all of those words.

### By hand

Without Node: `gh release download <tag> --repo <you>/forte-family-backups`, compare `sha256sum forte-family-<tag>.zip.age` with `file.sha256` in the manifest, `age --decrypt --identity $HOME/.ssh/id_ed25519 --output restore.zip forte-family-<tag>.zip.age`, then import as in step 3.

## The restore drill

A Backup counts only once it has been restored. The drill restores one into the dev deployment and compares it with the Backup. Deploy the commit the Backup's manifest names to it first, so its schema takes the data. Drill only into the dev deployment, and only while it runs a commit of `main`: never into a preview or a dev deployment that runs a branch, because code that nobody has reviewed could then read the Family's real data, Health included.

```sh
node scripts/backup/drill.mjs --repo <you>/forte-family-backups --identity $HOME/.ssh/id_ed25519 --deployment dev
```

1. It fetches, checks and decrypts the Backup, as the restore does.
2. It exports the target deployment, to put it back afterwards.
3. It imports the Backup with `--replace-all`, exports the deployment again and compares every table's documents, field by field, and every stored file's SHA-256 with the Backup.
4. It imports the saved data back and checks that the target holds what it held before.

It passes only when both comparisons find nothing. It fails on a Backup with no documents, and on an export holding anything it does not recognize, so a change in Convex's export format cannot pass unseen. It refuses a deployment whose `ALLOW_DEMO_SEED` is not `true`, which production never has, and one with `CONNECTORS` set, whose polls would change the restored Connections during the compare. A restored calendar is not read either, because its Connector is off there. The target's own made-up calendars are read once a day: if that falls into the few minutes of step 4, its comparison finds the difference, and the drill has to run again. It uses your Convex login, never a deploy key.

Its decrypted files live in one temporary folder that is deleted at the end, also after Ctrl+C, which first puts the target's own data back (press it twice to quit at once, and skip that). If putting the data back fails, it keeps the target's own data (never the Backup's) in a file and prints the command to import it.

While the drill runs, the target deployment holds the Family's real data. Dev and previews sign in through the staging WorkOS environment, where no real Member has an account, and Connections' sign-ins open only with production's `CONNECTOR_SEALING_KEY`, which dev and previews never hold, so nothing in the deployment reaches the Family's outside accounts.

## Run it locally

`backup.mjs` takes a Backup from your machine, with your Convex login. A dev or preview deployment's Backup stays on disk:

```sh
RECIPIENTS_FILE=recipients.txt node scripts/backup/backup.mjs --deployment dev --no-upload --out-dir .
```

With `--deployment prod`, `BACKUP_REPO=<owner>/<name>` and without `--no-upload`, it uploads, records the time on production (`backups:record`) and prunes, as the nightly run does. The parts that decide things (recipients, tags, pruning, the manifest, reading the export and comparing two) are in `scripts/backup/lib.mjs`, the upload's order of steps in `scripts/backup/steps.mjs`, and `npm test` tests both.
