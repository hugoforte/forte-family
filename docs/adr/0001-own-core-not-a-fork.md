---
status: accepted
---

# An own core, not a fork

ForteFamily is built as its own codebase. It copies ideas, and code where the license allows, from other open source projects, but it forks none of them. The Family it was first built for ran Yuvomi, a broad MIT family planner, and its maintainer wanted to own the code and design it around Agents from the first line.

## Considered options

- **Keep Yuvomi and add to it from outside.** Add-ons reach only its public API, and two Yuvomi upgrades in a month broke them. It stays as the bridge while slices replace it, not as the base.
- **Fork Yuvomi.** About 1.3 million lines including tests, by one maintainer, not designed for Agents, with 27 security advisories between August and November 2026 that a fork would have to fix alone.
- **Fork Tribu** (MIT, Python and Next.js). The one real fork base found: it has adult and child roles, two-factor sign-in, an audit log, and scoped tokens with an MCP server. It lacks Google Calendar, a Pantry, health, training, Projects and Meetings, which are the hard parts, and its stack differs from the maintainer's other Convex project.
- **Run several single-purpose apps** (grocy, Mealie, Vikunja, Donetick) behind one Agent layer. Fast to start, but four or five sign-ins, data models and upgrade streams, and per-Member Agent access breaks across them.

## Consequences

Where something already exists, ForteFamily learns from it rather than rebuilding blind: the Access levels and the Parents' queue from family-os, the stock model from grocy, the Google Calendar sync and health model from Yuvomi, and the Oura, Withings and Apple Health connectors of Open Wearables, whose ideas are ported to TypeScript since it is a Python service. [docs/research/2026-12-options.md](../research/2026-12-options.md) has the comparison.
