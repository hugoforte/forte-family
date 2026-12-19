# Options weighed, December 2026

Point-in-time research done on 2026-12-19, before choosing to build ForteFamily. Facts were true then and will drift. The decision it led to is [ADR-0001](../adr/0001-own-core-not-a-fork.md).

## All-in-one family planners

| Project | License | Verdict |
|---|---|---|
| [Yuvomi](https://github.com/ulsklyc/yuvomi) | MIT | Widest features (calendar with Google sync, tasks, shopping, meals, pantry, rewards, health, MCP, scoped tokens). Too big to own: about 214k lines of server code, 327k of UI and 800k of tests, one maintainer, about 17 releases a month, 27 security advisories from August to November 2026. A source to copy from. |
| [Tribu](https://github.com/itsDNNS/tribu) | MIT | The one real fork base: Python (FastAPI), Postgres and Next.js; adult and child roles, two-factor sign-in, single sign-on, audit log, per-module scoped tokens on its API and MCP, push, rewards with confirmation, recipe import, meal plan, shopping. Lacks Google Calendar, pantry, health, training, projects and meetings. One maintainer. |
| [family-os](https://github.com/onurceri/family-os) | AGPL | The most agent-first design found: each agent key gets Off, See, Suggest or At once per kind of item, and suggestions wait for a parent. Pre-1.0. Ideas to copy. |
| [OpenFamily](https://github.com/NexaFlowFrance/OpenFamily) | AGPL | Tokens only read or read-write, no MCP, no Google Calendar. |
| [LX Family](https://github.com/laxxx-lab/lx-family-planner) | MIT | No API. |
| [family-organizer](https://github.com/fivestones/family-organizer) | MIT | PIN sign-in only, tied to a hosted database service. Its allowance-from-chores logic is worth reading. |
| [Tiedenwerk](https://github.com/svenger87/tiedenwerk) | AGPL | No user accounts, only a family join code. |
| [FamilyHub](https://github.com/joe-bor/FamilyHub) | AGPL | One shared family sign-in. |
| [Homechart](https://github.com/candiddev/homechart) | not open source | Ruled out. |

## Single-purpose apps

| Project | License | Best at | Verdict |
|---|---|---|---|
| [grocy](https://github.com/grocy/grocy) | MIT | Pantry, barcodes, expiry | Copy its stock model and Open Food Facts lookup. PHP, one household per instance. |
| [Mealie](https://github.com/mealie-recipes/mealie) | AGPL | Recipe import from a link | Ideas; recipe-scrapers (MIT) does the import. |
| [Vikunja](https://github.com/go-vikunja/vikunja) | AGPL | Asana-like projects, best API | Ideas for Projects. |
| [Donetick](https://github.com/donetick/donetick) | AGPL | Chores, points, parent approval | Ideas for Chores and Rewards. |
| [KitchenOwl](https://github.com/TomBursch/kitchenowl) | AGPL | Shopping, native iOS app | Its MCP token writes to every household of a user. |
| [Tandoor](https://github.com/TandoorRecipes/recipes), [Planka](https://github.com/plankanban/planka) | not open source (Commons Clause, own license) | Recipes, boards | Ruled out. |

Running several of these side by side behind one Agent layer works only as a bridge: four or five sign-ins, data models and upgrade streams, and per-Member Agent access breaks across them.

## Health

- No active, multi-user, self-hosted family health record exists to fork. [Fasten OnPrem](https://github.com/fastenhealth/fasten-onprem) was archived in 2026; [Medplum](https://github.com/medplum/medplum) is a full FHIR server, heavy for one family; [wger](https://github.com/wger-project/wger) covers training and nutrition only.
- [Open Wearables](https://github.com/the-momentum/open-wearables) (MIT) already connects Oura, Withings and Apple Health. It is a Python service, so ForteFamily ports its ideas rather than running it.
- Lab Results are best stored in the shape of [FHIR Observations](https://hl7.org/fhir/R4/observation.html), with LOINC codes, UCUM units and the lab's own reference range per result. Body Scans have no usable LOINC codes, so local codes follow the [NHANES DXA fields](https://wwwn.cdc.gov/nchs/data/nhanes/dxa/dxx.pdf). Children's growth uses the [CDC growth tables](https://www.cdc.gov/growthcharts/cdc-data-files.htm) (public domain).
- Apple Health has no web API: a native app or an exporter such as [Health Auto Export](https://apps.apple.com/us/app/health-auto-export-json-csv/id1115567069) is needed. Its sending to a web address is a paid Premium feature, best effort, and runs only after the phone has been unlocked.
- The [Oura API](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API) needs an active Oura membership and [OAuth](https://cloud.ouraring.com/docs/authentication).
- [Withings](https://developer.withings.com/api-reference/) accounts created after October 12, 2026 need Withings+ for third-party access, and Apple Health is no way around it ([report](https://www.macobserver.com/news/withings-now-charges-new-users-99-a-year-for-apple-health-syncing/)). An older account keeps its access.
- No published study measures how accurately language models read lab PDFs, so every value read from a document stays a Draft until its Owner or a Parent approves it next to the page.
- HIPAA does not cover a store a family runs for itself ([HHS](https://www.hhs.gov/hipaa/for-professionals/faq/who-must-comply-with-hipaa-privacy-standards/index.html)); COPPA and the [FTC breach rule](https://www.ftc.gov/business-guidance/blog/2024/04/updated-ftc-health-breach-notification-rule-puts-new-provisions-place-protect-users-health-apps) cover businesses. ForteFamily follows HIPAA-grade practice anyway: encryption, per-Member access, an audit log and encrypted backups away from the deployment.

## Training

- Tonal has no public API. The first Family's current module signs in with each Member's Tonal password and polls every hour; Tonal locks an account after repeated sign-ins, so the module allows at most three an hour. It is the riskiest Connection.

## Building its own

- Convex Cloud, WorkOS AuthKit, one web app and a worker that dials out came out first; Postgres, Hono and Better Auth in one container came second. [ADR-0002](../adr/0002-one-deployment-per-family-on-convex.md) to [ADR-0006](../adr/0006-ai-runs-on-a-worker-the-family-controls.md) record the choices.
- Sources: [Convex security](https://www.convex.dev/security), [Convex pricing](https://www.convex.dev/pricing), [Convex file serving](https://docs.convex.dev/file-storage/serve-files), [Convex backups](https://docs.convex.dev/database/backup-restore), [self-hosted Convex](https://github.com/get-convex/convex-backend/blob/main/self-hosted/README.md), [WorkOS pricing](https://workos.com/pricing), [AuthKit for MCP](https://workos.com/docs/authkit/mcp), [Clerk pricing](https://clerk.com/pricing), [Clerk terms](https://clerk.com/legal/terms), [WorkOS terms](https://workos.com/legal/terms-of-service).
- No mature agent-first family system exists. Home Assistant's MCP sign-in and read-only mode, and Monica's API with an MCP server, are worth reading.
