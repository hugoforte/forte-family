# CI and deploying

How ForteFamily is built, tested and deployed, and how another family deploys its own. The words follow [GLOSSARY.md](../../GLOSSARY.md).

## How a change reaches production

- Vercel's git integration builds every push. Its build command (`vercel.json`) is `npx convex deploy --cmd 'npm run build' --preview-run seed:preview`, so one build deploys the Convex functions and the web app together.
- A push to `main` deploys production: the production Convex deployment and the production web app.
- A push to any other branch deploys that branch's own preview: a Vercel preview URL backed by a Convex preview deployment of its own, named after the branch. A new preview deployment runs `seed:preview` (`convex/seed.ts`), which adds a made-up Family with test accounts. It never touches a deployment whose Family has started.
- When a pull request closes, merged or not, `cleanup-preview.yml` deletes the branch's Vercel previews. The branch's Convex preview deployment deletes itself after 5 days.

## Checks

- `pr-checks.yml`, on every pull request and every push to `main`: `npm run check` (typechecks the backend, the app and the tests, then builds) and `npm test` (Vitest: the backend with `convex-test`, the app's helpers with jsdom).
- `preview-playwright.yml` runs Playwright against real deployments, on a phone-sized screen:
  - `e2e-guest`, on a pull request, against the branch's preview: a visitor with no session is asked to sign in on every path, and a sign-in that matches no Member sees nothing. This is the merge gate.
  - `e2e-members`, on a pull request, against the branch's preview: the test Parent sees email addresses, adds a Child, sees it in the Activity and removes them; the test Child sees no email addresses, no add form and no Activity.
  - `production-smoke`, after a push to `main` and every Monday: production serves the app and asks to sign in. It is read-only and never signs in.
- A job that lacks its secrets skips with a notice instead of failing, so a fork or a copy without Vercel gets no red CI.

## How the tests sign in

- The test accounts are in `convex/seedData.ts`: a Parent and a Child, who are Members of every preview's made-up Family, and a stranger, who is a Member of none. They use `example.org` addresses: WorkOS staging environments tie `example.com` to a test SSO connection, which refuses passwords.
- `scripts/e2e/ensure-test-accounts.mjs` runs before the tests and makes sure the accounts exist in the WorkOS staging environment with the password in the `E2E_PASSWORD` secret.
- The tests do not drive the AuthKit pages. `e2e/auth.ts` trades the password for a session through the WorkOS API and gives the app the refresh token the way AuthKit stores it, so the app then behaves as for a returning Member.

## Run it locally

```sh
npm install
npx convex dev            # first run: sign in to Convex and pick or create the project
npm run dev               # the app on http://localhost:5173 and the backend, both watching
npm run check
npm test
```

For the end-to-end tests against your dev deployment, seed it once with `npx convex run seed:preview`, then run `node scripts/e2e/ensure-test-accounts.mjs` and `npx playwright test --project=guest --project=parent --project=child` with `WORKOS_API_KEY` and `E2E_PASSWORD` set.

## Deploy your own

One Family, one deployment (ADR-0002). You need a Convex account, a Vercel account and a GitHub fork of this repository.

1. **Convex.** Run `npx convex dev` in your fork and create a project. Create its production deployment with `npx convex deployment create production --type prod --default`.
2. **WorkOS AuthKit.** In the Convex dashboard, connect a WorkOS team to your Convex team, or run `npx convex integration workos provision-team`. Create an environment for the project with `npx convex integration workos create-project-environment --name <name>`. In that environment add the redirect URIs `http://localhost:5173/callback`, `https://<production domain>/callback` and one wildcard for your Vercel previews, such as `https://<project>-*-<team>.vercel.app/callback`, and the same origins as CORS origins. A WorkOS production environment needs a payment card on the WorkOS team; a staging environment works for a Family until then.
3. **Convex environment variables.** Set `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` on the dev and production deployments (`npx convex env set NAME`, value on stdin), and as default environment variables for preview deployments in the project settings.
4. **Vercel.** Import the fork as a Vercel project; `vercel.json` sets the build. Add `CONVEX_DEPLOY_KEY`: a production deploy key (`npx convex deployment token create <name> --prod`) for Production, and a preview deploy key from the Convex project settings for Preview. Add `VITE_WORKOS_CLIENT_ID` for both.
5. **GitHub secrets** for the end-to-end tests: `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `VERCEL_AUTOMATION_BYPASS_SECRET` (from the Vercel project's deployment protection settings), `WORKOS_API_KEY` and `E2E_PASSWORD` (any long random string).
6. **Start the Family.** Once production has deployed, name the Family and add its first Parent, then sign in with that email address:

   ```sh
   npx convex run --prod family:start '{"familyName": "The Example Family", "parentName": "Pat", "parentEmail": "pat@example.org"}'
   ```

   The first Parent adds every other Member in the app.
