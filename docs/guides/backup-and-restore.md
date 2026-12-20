# Backup and restore

How a Family's data is backed up every night, kept away from its deployment, and brought back. The words follow [GLOSSARY.md](../../GLOSSARY.md). The Convex free plan has no timed backups, so ForteFamily takes its own ([ADR-0002](../adr/0002-one-deployment-per-family-on-convex.md)).

## How it works

- Every night a GitHub Actions workflow exports the production Convex deployment with `npx convex export --include-file-storage`: every table and every stored file.
- The export is encrypted with [age](https://age-encryption.org) to every public key in a `recipients.txt`, and only the encrypted file leaves the runner.
- It is kept as a GitHub release in a **private backups repository**, tagged `backup-YYYY-MM-DD-HHMMSS` (UTC). Each release holds two files:
  - `forte-family-<tag>.zip.age`: the encrypted export.
  - `forte-family-<tag>.manifest.json`: unencrypted, so it names nothing from inside the export: the app repository and commit that took it, and the encrypted file's size and SHA-256, which the restore checks.
- Once GitHub shows both files at their full size, releases beyond the newest 30 are deleted. A release that did not upload whole is deleted instead, so it never counts as a backup.
- A failed run opens an issue in the backups repository titled `Nightly backup failed: YYYY-MM-DD`, or comments on the one already open.

### Why two repositories

The work is done by the reusable workflow [`.github/workflows/backup.yml`](../../.github/workflows/backup.yml) in this repository, which never runs here. The private backups repository calls it on a schedule and holds the three things that must stay private: the production deploy key (secret `CONVEX_DEPLOY_KEY`), the recipients and the releases. A called workflow runs in its caller's context, so the deploy key and the token that writes releases exist only in runs the backups repository starts. Code in a pull request to this repository never runs with them.

The caller runs this repository's `main`, which is what production runs, so the export is taken with the same Convex version and schema as production.

## Set it up

For your own deployment, once production runs (step 6 of "Deploy your own" in [ci-and-deploy.md](ci-and-deploy.md)):

1. **Create a private repository** for the backups, such as `<you>/forte-family-backups`.
2. **Add `recipients.txt`**: one age or SSH public key per line (`age1…`, `ssh-ed25519 …` or `ssh-rsa …`), `#` starts a comment. List the SSH key of each machine you would restore from, and one age key kept somewhere safe away from all of them, such as a password manager (`age-keygen` makes one). Anyone holding the private half of any key can read every backup taken while it was listed.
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
       secrets:
         CONVEX_DEPLOY_KEY: ${{ secrets.CONVEX_DEPLOY_KEY }}
   ```

   `app-repository` names the same copy of ForteFamily as `uses:`; the workflow checks out its scripts from there. `keep` (default 30), `app-ref` (default `main`) and `recipients-file` (default `recipients.txt`) are optional inputs.
4. **Add the deploy key** as the backups repository's `CONVEX_DEPLOY_KEY` secret. From a checkout of ForteFamily linked to your Convex project, this makes a production deploy key and stores it without ever showing it:

   ```sh
   npx convex deployment token create nightly-backup --prod | gh secret set CONVEX_DEPLOY_KEY --repo <you>/forte-family-backups
   ```

   A Convex deploy key can also deploy and change data, not only export it, so keep it in that repository alone.
5. **Run it once by hand** (`gh workflow run nightly.yml --repo <you>/forte-family-backups`), check the release, then run the drill below.

## Restore

Restoring takes two steps on purpose: the restore script fetches, checks and decrypts a backup, and replacing a deployment's data is a separate command you run yourself. You need Node, `gh` logged in with read access to the backups repository, `age`, and the private half of one of the backup's recipients.

1. From a checkout of ForteFamily, fetch and decrypt the newest backup (or `--tag backup-YYYY-MM-DD-HHMMSS` for another):

   ```sh
   node scripts/backup/restore.mjs --repo <you>/forte-family-backups --identity ~/.ssh/id_ed25519 --out restore.zip
   ```

   It refuses a file whose size or SHA-256 differs from its manifest, and a decrypted file that is not a ZIP file. With an SSH key that has a passphrase, age asks for it.
2. Check out the commit the manifest names (it is printed), so the deployment's schema matches the data, and deploy it if production runs something else.
3. Import, replacing all data, then delete the decrypted file: it holds the Family's data unencrypted.

   ```sh
   npx convex import --replace-all --prod restore.zip
   ```

   `--replace-all` deletes every table the backup does not hold. Anything written since the backup is lost.

### By hand

Without Node: `gh release download <tag> --repo <you>/forte-family-backups`, compare `sha256sum forte-family-<tag>.zip.age` with `file.sha256` in the manifest, `age --decrypt --identity ~/.ssh/id_ed25519 --output restore.zip forte-family-<tag>.zip.age`, then import as in step 3.

## The restore drill

A backup counts only once it has been restored. The drill restores one into a dev or preview deployment and compares it with the backup:

```sh
node scripts/backup/drill.mjs --repo <you>/forte-family-backups --identity ~/.ssh/id_ed25519 --deployment dev
```

1. It fetches, checks and decrypts the backup, as the restore does.
2. It exports the target deployment, to put it back afterwards.
3. It imports the backup with `--replace-all`, exports the deployment again and compares every table's documents, field by field, and every stored file's SHA-256 with the backup.
4. It imports the saved data back and checks that the target holds what it held before.

It passes only when both comparisons find nothing. It refuses a deployment whose `ALLOW_DEMO_SEED` is not `true`, which production never has (see "Deploy your own"), and it uses your Convex login, never a deploy key. Every decrypted file is deleted at the end. If putting the target's own data back fails, it keeps that data (never the backup's) in a file and prints the command to import it.

While the drill runs, the target deployment holds the Family's real data. Dev and previews sign in through the staging WorkOS environment, where no real Member has an account, and slice 1 has no Connectors, so nothing in the deployment reaches the Family's outside accounts.

## Run it locally

`backup.mjs` takes a backup from your machine, with your Convex login, and can leave it on disk instead of uploading it:

```sh
RECIPIENTS_FILE=recipients.txt node scripts/backup/backup.mjs --deployment dev --no-upload --out-dir .
```

With `BACKUP_REPO=<owner>/<name>` and without `--no-upload`, it uploads and prunes as the nightly run does. The parts that decide things (recipients, tags, pruning, the manifest, reading the export and comparing two) are in `scripts/backup/lib.mjs` and tested by `npm test`.
