---
status: accepted
---

# An own core, not a fork

ForteFamily is built as its own codebase. It copies ideas, and code where the license allows, from other open source projects, but it forks none of them. The family it was first built for ran Yuvomi, a broad MIT family planner, and its owner wanted to own the code and design it around Agents from the first line.

## Considered options

- **Keep Yuvomi and add modules.** Modules reach only its public API, and two Yuvomi upgrades in a month broke them. It stays as the bridge while slices replace it, not as the base.
- **Fork Yuvomi.** About 1.3 million lines including tests, by one maintainer, not designed for Agents, with 27 security advisories between August and November 2026 that a fork would have to fix alone.
- **Fork Tribu** (MIT, Python and Next.js). The one real fork base found: it has roles, two-factor sign-in, an audit log, and scoped tokens with an MCP server. It lacks Google Calendar, a pantry, health, training, projects and meetings, which are the hard parts, and its stack differs from the owner's other Convex projects.
- **Run several single-purpose apps** (grocy, Mealie, Vikunja, Donetick) behind one agent layer. Fast to start, but four or five user models, sign-ins and upgrade streams, and per-Member Agent access breaks across them.

## Consequences

Where something already exists, ForteFamily borrows it rather than rebuilding blind: the Access levels and the parent approval queue from family-os, the stock model from grocy, the Oura, Withings and Apple Health connectors from Open Wearables, and the Google Calendar sync and health model from Yuvomi. [docs/research/2026-12-options.md](../research/2026-12-options.md) has the comparison.
