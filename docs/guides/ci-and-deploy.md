# CI and deploying

How ForteFamily is built, tested and deployed, and how another family deploys its own. The words follow [GLOSSARY.md](../../GLOSSARY.md).

## How a change reaches production

- Vercel's git integration builds every push. Its build command (`vercel.json`) is `npx convex deploy --cmd 'npm run build' --preview-run seed:preview`, so one build deploys the Convex functions and the web app together.
- A push to `main` deploys production: the production Convex deployment and the production web app.
- A push to any other branch deploys that branch's own preview: a Vercel preview URL backed by a Convex preview deployment of its own, named after the branch. A new preview deployment runs `seed:preview` (`convex/seed.ts`), which adds a made-up Family with test accounts. It refuses to run unless the deployment's `ALLOW_DEMO_SEED` is `true`, which only previews and dev have, and it never touches a deployment whose Family has started.
- `cleanup-preview.yml` deletes a branch's Vercel previews when its pull request is merged into `main`: on the push to `main`, it finds the pull requests whose merge commits the push carried (several, when a stack lands at once) and deletes the previews their branches built before merging. Every night it also deletes all previews of each branch with no open pull request whose newest preview is over 3 days old: pull requests closed unmerged, stacked pull requests merged into another branch, and branches never opened as a pull request (so a branch pushed without one loses its preview link after 3 quiet days). To clean one branch now: `gh workflow run cleanup-preview.yml -f branch=<branch>`. To run the sweep now: `gh workflow run cleanup-preview.yml`, with `-f dry_run=true` to list what it would delete. When the environment holds the Convex secrets below, each run also deletes the Convex preview deployment of each of those branches that no Vercel preview still uses: a branch pushed again after its merge keeps it, a branch cleaned by hand loses it unless it has an open pull request, and the sweep leaves a Convex preview no Vercel preview knows (one made by hand) to expire. Otherwise each deletes itself after 5 days, and many pull requests in those 5 days can fill the Convex team's deployment quota, which fails every new preview.

## Checks

- `pr-checks.yml`, on every pull request and every push to `main`: `npm run check` (typechecks the backend, the app, the tests and the backup scripts, then builds) and `npm test` (Vitest: the backend with `convex-test`, the app's helpers with jsdom, the backup and CI scripts' logic with Node, and the prototype's files).
- `backup.yml` never runs in this repository: it is the reusable workflow a private backups repository calls every night ([backup-and-restore.md](backup-and-restore.md)).
- `preview-playwright.yml` runs Playwright against real deployments, on a phone-sized screen:
  - `e2e-guest`, on a pull request, against the branch's preview: a visitor with no session is asked to sign in on every path, and a sign-in that matches no Member sees nothing. This is the merge gate.
  - `e2e-members`, on a pull request, against the branch's preview: the test Parent sees email addresses, adds a Child (whose sign-in is set up, which a preview only pretends, and who has none to reset yet), sees it in the Activity and removes them, sets an Agent's Access and sees that in the Activity, sees the Proposals waiting for a Parent, and is told that no Worker is set up (previews have none), with no check to press and no notice that AI Work waits; the test Child sees no email addresses, no add form, no Activity, cannot set Access, sees only their own Proposals, and finds notifications off for their device with a button to turn them on (previews have VAPID keys as preview defaults) and the service worker served as a script, and logs a Workout with an Exercise from the catalog, sees it in their history and deletes it; the two together (the `family` project, a browser each): the Parent adds a Chore for the Child, the Child marks it done, the Parent confirms it and the Child's Points go up; the Child buys a Reward the Parent added, sees the Points go down and the Purchase in their Points history, and the Parent gives it; a Chore the Parent changes in one browser while editing it in another is not overwritten, and the open form loads the current version; and a Chore the Child adds waits as a Proposal that the Parent declines.
  - `production-smoke`, after a push to `main` and every Monday: production serves the app and asks to sign in. It is read-only and never signs in.
- The Playwright jobs find the deployment to test in the GitHub Deployments that Vercel creates for each commit, with the job's own `GITHUB_TOKEN`. The Vercel token, and the Convex cleanup token, are not repository secrets: they live in the `vercel-cleanup` environment, whose deployment branch rule admits `main` only, and only `cleanup-preview.yml` uses them. No branch's code can read them, neither a workflow a branch adds nor a branch's copy of `cleanup-preview.yml`. So the cleanup never runs on `pull_request`: a pull request's close, merged or not, runs as `refs/pull/<n>/merge` with the pull request's copy of the workflow, and the environment refuses it. When several Vercel projects deploy the repository, set the variable `VERCEL_PROJECT_NAME`: Vercel then names the environments `Preview – <project>`.
- `main` changes only through a pull request: the repository ruleset "main: pull requests only" refuses a direct push, a force-push and deleting the branch, and has no bypass list. It needs no approval, so whoever may merge still merges alone. Without it, anyone who can push could put a workflow on `main` and read the environment's token.
- `prototype-pages.yml`, on a push to `main` that changes `prototype/` and on demand (`gh workflow run prototype-pages.yml`): publishes the folder `prototype/`, and nothing else, to the repository's GitHub Pages site. It needs Pages set to deploy from GitHub Actions (Settings, Pages, Source); without that it skips with a notice. The prototype is plain static files with made-up data: the app never imports it, and the typecheck, the build and Playwright never read it. Vitest does: `npm test` runs `scripts/ci/prototype-*.test.mjs`, which load its files to check its themes, feedback, layout rules and links.
- A change made only of `prototype/` and that workflow builds no Vercel deployment and runs no end-to-end job: `vercel.json`'s `ignoreCommand` runs `scripts/ci/vercel-ignore-build.mjs`, which skips the build when every file changed since the last production deployment (production) or on the branch against `main` (a preview) is one of `scripts/ci/prototype-paths.mjs`'s paths, and `preview-playwright.yml` ignores the same paths. `npm test` checks that the two lists match. When the script cannot tell, it builds. Should `e2e-guest` ever become a required check, a prototype-only pull request would wait on it forever: GitHub counts a workflow skipped by its paths as pending.
- Known and accepted: the Vercel token in `vercel-cleanup` is the value that was once a repository secret. Only branch code could have read it then, and only the owner and their agents push branches, so it was not rotated.
- A job that lacks its secrets skips with a notice instead of failing, so a fork or a copy without Vercel gets no red CI. Where the repository variable `E2E_REQUIRED` is `true`, a missing secret fails the job instead, so the merge gate cannot pass without running a test.
- CI records no Playwright traces: they would hold the test accounts' sessions and the Vercel bypass secret, and a public repository's artifacts are downloadable by anyone.

## How the tests sign in

- The test accounts are in `convex/seedData.ts`: a Parent and a Child, who are Members of every preview's made-up Family, and a stranger, who is a Member of none. They use `example.org` addresses: WorkOS staging environments tie `example.com` to a test SSO connection, which refuses passwords.
- `scripts/e2e/ensure-test-accounts.mjs` runs before the tests and makes sure the accounts exist in the WorkOS staging environment with the password in the `E2E_PASSWORD` secret. That environment is the previews' and dev's only: production has a WorkOS environment of its own, which CI holds no key for, so nothing in CI or in a preview can touch a real Member's sign-in.
- The app itself makes no WorkOS user on a preview or dev, whatever key they hold: where `ALLOW_DEMO_SEED` is `true`, it only pretends to (`convex/lib/workosUsers.ts`), so the Members the tests add leave none behind. Every preview has it, since `seed:preview` fails the build without it. To sign in there as a Member you added, sign up in the staging environment. The backend's unit tests fake WorkOS, and `convex/test.offline.ts` stops any test that fakes no service from reaching one.
- The tests do not drive the AuthKit pages. `e2e/auth.ts` trades the password for a session through the WorkOS API and gives the app the refresh token the way AuthKit stores it, so the app then behaves as for a returning Member.

## Run it locally

```sh
npm install
npx convex dev            # first run: sign in to Convex and pick or create the project; writes .env.local
# add VITE_WORKOS_CLIENT_ID=<staging client ID> to .env.local (step 2 of "Deploy your own")
npm run dev               # the app on http://localhost:5173 and the backend, both watching
npm run check
npm test
```

For the end-to-end tests against your dev deployment, seed it once with `npx convex run seed:preview` (dev needs `ALLOW_DEMO_SEED=true`), then run `node scripts/e2e/ensure-test-accounts.mjs` and `npx playwright test --project=guest --project=parent --project=child --project=family` with `WORKOS_API_KEY` (the staging environment's) and `E2E_PASSWORD` set. Playwright reads `VITE_WORKOS_CLIENT_ID` from `.env.local`.

## Deploy your own

One Family, one deployment (ADR-0002). You need a Convex account, a Vercel account and a GitHub fork of this repository.

1. **Convex.** Run `npx convex dev` in your fork and create a project. Create its production deployment with `npx convex deployment create production --type prod --default`.
2. **WorkOS AuthKit.** In the Convex dashboard, connect a WorkOS team to your Convex team, or run `npx convex integration workos provision-team`. Create two environments for the project, never one shared by both:
   - **Staging**, for dev and previews: `npx convex integration workos create-project-environment --name <name>-staging`. Add the redirect URIs `http://localhost:5173/callback` and one wildcard for your Vercel previews, such as `https://<project>-*-<team>.vercel.app/callback`, and the same origins as CORS origins.
   - **Production**: `npx convex integration workos create-project-environment --name <name>-production --production`, which needs a payment card on the WorkOS team. Add only the exact redirect URI `https://<production domain>/callback` and that origin as a CORS origin: no wildcard, since anyone can create a Vercel project whose preview URL matches one.
3. **Convex environment variables.** Set `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` (`npx convex env set NAME --deployment <name>`, value on stdin): the production environment's on the production deployment; the staging environment's on the dev deployment and as default environment variables for preview deployments in the project settings. Set `ALLOW_DEMO_SEED` to `true` on the dev deployment and as a preview default, never on production, where it would also keep the app from making the WorkOS users Members sign in as. To let outside AI clients sign in, set `WORKOS_AUTHKIT_DOMAIN` on production as [outside-ai-clients.md](outside-ai-clients.md) says; to run AI Work, set `WORKER_TOKEN_SHA256` as [worker.md](worker.md) says; to bring Workouts in from outside services, set `CONNECTOR_SEALING_KEY` and `CONNECTORS` as [connectors.md](connectors.md) says. For push notifications, give production and the previews each a VAPID key pair of their own: `node scripts/push/vapid-keys.mjs https://<production domain> env set --deployment <production name>`, and `node scripts/push/vapid-keys.mjs https://<production domain> env default set --type preview --deployment <production name>`. The script makes a new pair and hands `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` to `npx convex` on its stdin, so the private key never shows in a terminal or a command line; without all three, push is off and the Notifications page says so. New keys (add `--force` to replace set ones) end every device's subscription; the app moves a device to the new keys the next time the Member who turned notifications on there opens it. A device that does not know that Member, as one not opened since it was turned on in an older version of the app, needs notifications turned on again on the Notifications page.
4. **Vercel.** Import the fork as a Vercel project; `vercel.json` sets the build. Its `/mcp` rewrite names this Family's production host and deployment: change both, or remove it, as [outside-ai-clients.md](outside-ai-clients.md) says. Add `CONVEX_DEPLOY_KEY`: a production deploy key (`npx convex deployment token create <name> --prod`) for Production, and a preview deploy key from the Convex project settings for Preview. Add `VITE_WORKOS_CLIENT_ID`: the production environment's client ID for Production, the staging one's for Preview. Add your production domain to the project: `*.vercel.app` URLs sit behind Vercel's login, a custom domain does not.
   In the project's Git settings, turn on **Create Deployments in GitHub** (`gitProviderOptions.createDeployments`): the end-to-end jobs find each commit's preview and production URL in those GitHub Deployments.
5. **GitHub secrets** for the end-to-end tests: `VERCEL_AUTOMATION_BYPASS_SECRET` (from the Vercel project's deployment protection settings), `WORKOS_API_KEY` (the staging environment's) and `E2E_PASSWORD` (any long random string). For `cleanup-preview.yml`, an environment `vercel-cleanup` (Settings, Environments) with the deployment branch rule "Selected branches: `main`" and the environment secrets `VERCEL_TOKEN`, `VERCEL_PROJECT_ID` and `VERCEL_TEAM_ID`, and optionally `CONVEX_CLEANUP_TOKEN` (a Convex team access token, from the Convex dashboard's team settings) and `CONVEX_PROJECT_ID` (the project's numeric `id` in `GET https://api.convex.dev/v1/teams/<team id>/list_projects`) so its Convex previews go too; set both or neither, since one alone fails the run. Never make them repository secrets: a branch could read those. Then add a branch ruleset (Settings, Rules) on `main` with no bypass list that restricts deletions, blocks force pushes and requires a pull request before merging (0 approvals), so nothing reaches `main`, and that environment, without a pull request. **GitHub variables:** `VITE_WORKOS_CLIENT_ID` (the staging client ID), `PRODUCTION_BASE_URL` (`https://<production domain>`, for the production smoke test) and `E2E_REQUIRED` (`true` once the secrets are in).
6. **Start the Family.** Once production has deployed, name the Family and add its first Parent, then sign in with that email address:

   ```sh
   npx convex run --prod family:start '{"familyName": "The Example Family", "parentName": "Pat", "parentEmail": "pat@example.org"}'
   ```

   The first Parent adds every other Member in the app. Once they have signed in, you can close sign-up: see "Who can sign in" below.

7. **Back it up.** Set up the nightly encrypted backup in a private repository of its own, then run the restore drill once: [backup-and-restore.md](backup-and-restore.md).

## Who can sign in

A person needs two things: a WorkOS user with their email address, to get through AuthKit, and a Member with that address, to see anything of the Family.

When a Parent adds a Member, the app makes sure the WorkOS user exists (`convex/signInSetup.ts`). It uses the one there is, or makes one with the email address only, and AuthKit makes the person prove the address when they sign in. The Family page shows how it went. If WorkOS fails, the Member stays, every Parent sees a notice on every page, and **Set up sign-in** beside the Member tries again. Trying again never makes a second Member or a second WorkOS user. `npx convex logs --prod` says why it failed, naming the Member by id only.

The same button stands beside a Member who has not signed in and was added before the app made WorkOS users: tap it once for each. A Member who has signed in needs nothing.

So AuthKit's sign-up can be off in the production environment, and then no one but the people Parents add can get a WorkOS user. Before you turn it off (the WorkOS dashboard, the production environment, _Authentication_, **Sign up**), open the Family page as a Parent: every Member who has not signed in must show "Their sign-in is set up." One who shows **Set up sign-in**, a sign-in problem or "Setting up their sign-in…" could not get in yet. Leave it on in staging, where previews make no WorkOS users.

Removing a Member leaves their WorkOS user. With it they can still sign in to AuthKit, and see only "You're not a Member of this Family"; their outside AI clients are refused. Adding them again uses the same WorkOS user. Delete the user in the WorkOS dashboard if they should not be there at all.

## When a sign-in no longer links

A Member whose sign-in was recreated (a new WorkOS user with the same email address) sees "Your sign-in needs a reset". A Parent taps **Reset sign-in** beside them on the Family page, and their next sign-in links again. When no Parent can sign in, for example the only Parent's own sign-in was recreated, reset it from the Convex CLI:

```sh
npx convex run --prod members:resetSignInByEmail '{"email": "pat@example.org"}'
```

Both are recorded in the Activity, and both make the WorkOS user again if it is gone. A reset signs no one out.
