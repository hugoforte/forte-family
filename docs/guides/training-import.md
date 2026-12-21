# Training history import

How a Member brings their training history in from the planner ForteFamily replaces: Yuvomi with the household's `training` module from yuvomi-modules. It is done once per person, and nothing moves until someone runs the export on the machine that holds the planner's data. The words follow [GLOSSARY.md](../../GLOSSARY.md).

## What comes in

- Each Workout logged on the old planner's page (its StrongLifts sessions, on a barbell or on the Tonal): its Exercises in order, the equipment each was done on, its notes, and every Set with its kind, reps, weight, time, distance and RPE. Weights become kilograms as the bar or the Tonal's dial showed them (the planner's early Tonal sessions kept one arm's pounds; the export doubles them); each Member still sees their own unit. A StrongLifts session stays tagged as the workout it was (A or B), unless the Member already follows a Program here: then every session comes in untagged, so the Program neither counts one twice nor reads them all each time it is shown. How long each Workout took does not come in: the planner kept that elsewhere.
- Not the old planner's Tonal sessions: the Tonal Connection brings those in from Tonal itself ([connectors.md](connectors.md)). The export counts them, so you can check they all arrive. A session logged on the page and done on the Tonal that began within 3 hours of one of them is the same session, so the export leaves it out and counts it too.
- Where StrongLifts 5×5 stood, when the person followed it: each Exercise's working weight on the barbell and its misses in a row, whether warm-ups were on, and which workout comes next. ForteFamily's StrongLifts keeps barbell weights only, so the old planner's Tonal weights are listed on the page as not carried over, to note before the file is deleted, and left out; a person who followed it on the Tonal only starts here from the empty bar, so the page leaves **Carry on** unticked for them. A weight the planner had deloaded below the empty bar starts at the bar, and the page says so.
- Each Exercise is found as a Connector's are: the catalog's for a catalog Exercise; the one the Tonal Connection uses for a Tonal exercise; else the Family's own of the same name and type; else a new one of the Family's own. Parents see the Exercises added, and each batch of Workouts, in the Activity.

Each Workout comes in once, however often the file is brought in, so bringing it in again after a failure is safe. A Workout the Training rules refuse, such as one with more than 30 Exercises, is named on the page and skipped. A Member who already follows a Program keeps it: stop it first to carry StrongLifts over.

## Who can

A Member brings in their own history, with Act in Training. A Parent brings in anyone's. Agents cannot. Only a Parent's import adds Exercises the Family lacks: a Child's refuses a Workout that needs one, named on the page, until a Parent adds it and the file is brought in again.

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

## Code

- [`scripts/import/planner.mjs`](../../scripts/import/planner.mjs) reads the old planner's database into the file; [`export-planner-training.mjs`](../../scripts/import/export-planner-training.mjs) runs it, and [`planner-copy.mjs`](../../scripts/import/planner-copy.mjs) makes the copy `--planner` reads.
- [`convex/imports.ts`](../../convex/imports.ts) takes the Workouts and the Program, through [`convex/lib/outsideWorkouts.ts`](../../convex/lib/outsideWorkouts.ts), which Connections use too.
- [`src/pages/TrainingImport.tsx`](../../src/pages/TrainingImport.tsx) is the page.
