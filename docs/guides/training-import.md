# Training history import

How a Member brings their training history in from the planner ForteFamily replaces: Yuvomi with the household's `training` module from yuvomi-modules. It is done once per person, and nothing moves until someone runs the export on the machine that holds the planner's data. The words follow [GLOSSARY.md](../../GLOSSARY.md).

## What comes in

- Each Workout logged on the old planner's page (its StrongLifts sessions, on a barbell or on the Tonal): its Exercises in order, the equipment each was done on, its notes, and every Set with its kind, reps, weight, time, distance and RPE. Weights become kilograms as the bar or the Tonal's dial showed them (the planner's early Tonal sessions kept one arm's pounds; the export doubles them); each Member still sees their own unit. A StrongLifts session stays tagged as the workout it was (A or B), unless the Member already follows a Program here: then every session comes in untagged, so the Program neither counts one twice nor reads them all each time it is shown. How long each Workout took does not come in: the planner kept that elsewhere.
- Not the old planner's Tonal sessions: the Tonal Connection brings those in from Tonal itself ([connectors.md](connectors.md)). The export counts them, so you can check they all arrive. A session logged on the page and done on the Tonal that began within 3 hours of one of them is the same session, so the export leaves it out and counts it too.
- Where StrongLifts 5×5 stood, when the person followed it: each Exercise's working weight on the barbell and its misses in a row, whether warm-ups were on, and which workout comes next. ForteFamily's StrongLifts keeps barbell weights only, so the old planner's Tonal weights are listed on the page as not carried over, to note before the file is deleted, and left out; a person who followed it on the Tonal only starts here from the empty bar, so the page leaves **Carry on** unticked for them. A weight the planner had deloaded below the empty bar starts at the bar, and the page says so.
- Each Exercise is found as a Connector's are: the catalog's for a catalog Exercise; the one the Tonal Connection uses for a Tonal exercise; else the Family's own of the same name and type; else a new one of the Family's own. Parents see the Exercises added, and each batch of Workouts, in the Activity.

Each Workout comes in once, however often the file is brought in, so bringing it in again after a failure is safe. A Workout the Training rules refuse, such as one with more than 30 Exercises, is named on the page and skipped. A Member who already follows a Program keeps it: stop it first to carry StrongLifts over.

## Who can

A Member brings in their own history, with Act in Training. A Parent brings in anyone's. Agents cannot through the app. An admin of the deployment (a Convex login that may deploy it) may bring in anyone's from the command line, below. Only a Parent's import adds Exercises the Family lacks: a Child's refuses a Workout that needs one, named on the page, until a Parent adds it and the file is brought in again.

## Export the history

On the Windows machine that runs the old planner, in a plain (not Administrator) PowerShell, from a checkout of this repository at `main`, with Node 22.13 or later:

```powershell
node scripts/import/export-planner-training.mjs --planner "$env:USERPROFILE\Downloads\forte-family-training-history.json"
```

The planner's data folder is readable only by the planner's service account, so `--planner` copies its `training.db` first, and Windows asks once to allow that. The folder is the `--data` the planner's scheduled task (`Yuvomi Modules`) starts it with. One elevated PowerShell copies `training.db` and its write-ahead log with robocopy's backup mode, which reads past the folder's permissions without changing them. It copies again until two copies in a row are the same bytes, so the two files are from one moment while the planner keeps running; if the planner keeps writing through 5 copies, the command stops and says to try again in a minute. The copy goes in a folder in your temp folder that is made yours alone (you, SYSTEM and Administrators, nothing inherited) before anything is copied into it. It is checked for damage before it is read, and deleted once the export has read it. A run stopped with Ctrl+C cannot delete its copy, so a later run deletes it once it is over an hour old; if a copy cannot be deleted, the command names it. Declining the prompt copies nothing.

Elsewhere, or with a copy of the database you made yourself, give its path instead:

```powershell
node scripts/import/export-planner-training.mjs <path to training.db> <path to the file to write>
```

Either way, write the file outside the repository: the command refuses a path inside it, and refuses to write over a file already there. It opens `training.db` read-only, refuses a damaged one, and reads it in one go. It prints, for each person in the database (by their old user id), how many Workouts it exported, how many Tonal sessions it left for the Tonal Connection (and page sessions left out as the same as one), and what their StrongLifts is planned on.

The file holds the history it exports: keep it on that machine, and delete it once it is brought in.

## Bring it in

1. Open `/training/import` in ForteFamily (the page is not linked from the app, since it is needed once), signed in as the Member, or as a Parent.
2. Choose the file. The page lists each person in it, with their Workouts, Tonal sessions and StrongLifts weights.
3. For each person to bring in, choose the Member they are (a Parent chooses each time; bringing a person in as the wrong Member takes deleting their Workouts by hand), leave **Carry on StrongLifts from these weights** ticked to carry the Program over, and choose **Bring in**. The page sends the Workouts 50 at a time and says how many came in.
4. Delete the file.

## Or bring it in from the command line

For an admin of the deployment, such as an agent on the machine that runs the nightly Backup with its Convex login, from a checkout of this repository after `npm ci`. First see who is in the file, without reading the deployment:

```powershell
node scripts/import/bring-in-planner-training.mjs <path to the file> --people
```

That prints, for each person (by their old user id), how many Workouts, from which day to which, and where their StrongLifts stands. Then give each person the name of the Member they are, check, and bring them in:

```powershell
node scripts/import/bring-in-planner-training.mjs <path to the file> --deployment <name> --person <old user id>=<Member name> --dry-run
node scripts/import/bring-in-planner-training.mjs <path to the file> --deployment <name> --person <old user id>=<Member name>
```

Give `--person` once for each person in the file. A name matches a Member's whatever its case and spacing, and must match exactly one. Before anything is written, `--dry-run` included, it refuses a person given no Member, a name that is not exactly one Member's, two people given one Member, a Member who has Workouts from the old planner already (it ran before), and carrying StrongLifts on for a Member who follows a Program; it also asks the deployment whether it would take each StrongLifts, so a Program it would refuse stops the run before any Workout is written. To bring a person's Workouts in without their StrongLifts, add `--skip-program <old user id>`.

It brings the Workouts in as the Member's own and carries StrongLifts on wherever the planner has barbell weights, as the page does with the box ticked. As on the page, only a Parent's import adds Exercises the Family lacks: a Child's refuses a Workout that needs one, and the command names it. The Activity says these came "from the old planner, from the command line". Afterwards it checks each Member's count of Workouts from the old planner against the file, less any the Training rules refused, and prints both.

It runs once: a second run is refused, by the command and by the deployment. A run that stopped partway (the network, a refusal) says who finished; fix the cause and run the same command with `--resume`, which skips the Workouts already in and refuses a Member whose planner Workouts are not all from this file. Delete the file afterwards.

## Code

- [`scripts/import/planner.mjs`](../../scripts/import/planner.mjs) reads the old planner's database into the file; [`export-planner-training.mjs`](../../scripts/import/export-planner-training.mjs) runs it, and [`planner-copy.mjs`](../../scripts/import/planner-copy.mjs) makes the copy `--planner` reads.
- [`convex/imports.ts`](../../convex/imports.ts) takes the Workouts and the Program, through [`convex/lib/outsideWorkouts.ts`](../../convex/lib/outsideWorkouts.ts), which Connections use too.
- [`src/pages/TrainingImport.tsx`](../../src/pages/TrainingImport.tsx) is the page.
- [`scripts/import/bring-in-planner-training.mjs`](../../scripts/import/bring-in-planner-training.mjs) is the command line, with its checks in [`planner-import.mjs`](../../scripts/import/planner-import.mjs); it calls `convex/imports.ts`'s internal `cli*` functions, which no app session or Agent reaches.
