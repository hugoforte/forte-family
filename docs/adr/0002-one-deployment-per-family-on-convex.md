---
status: accepted
---

# One deployment per Family, on Convex

Each Family runs its own deployment: one Convex project for the backend and one web app, with no backend shared between families. A Family's data is kept apart from every other Family's by construction, not by a filter in every query, and the deploy guide for another family is the same steps the first Family took. Convex Cloud gives realtime updates, timed background work (such as Connectors that sync on a timer), file storage, encryption at rest and patching without a server to run; the same code runs on self-hosted Convex for a family that wants it.

## Consequences

Convex has no row-level security, so every function checks the caller's Access itself. File links in Convex open for anyone who holds them, so Lab Reports and Body Scans are served only through a function that checks the caller. The free plan has no timed backups, so ForteFamily makes its own nightly encrypted export and keeps it away from the deployment.
