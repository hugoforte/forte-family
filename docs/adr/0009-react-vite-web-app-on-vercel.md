---
status: accepted
---

# A React and Vite web app, hosted on Vercel

The web app is a single-page React app built with Vite and hosted on Vercel, the same shape as the maintainer's other Convex project, so its tooling, preview deployments and know-how carry over. Every pull request gets its own Vercel preview.

## Considered options

- **Next.js.** Server rendering adds nothing to an app that only signed-in Members use, and Convex already serves the data.
- **Expo for web.** One codebase with a future native app, but ADR-0004 rules out the native app.
