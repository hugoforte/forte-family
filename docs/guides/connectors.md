# Connectors

How outside services bring their data in. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0011](../adr/0011-outside-services-plug-in-as-connectors.md).

## How it works

- A Connector reaches one outside service, such as a training app. It lives in its own folder under [`convex/connectors/`](../../convex/connectors/) and implements the interface in [`types.ts`](../../convex/connectors/types.ts). The core, [`convex/connections.ts`](../../convex/connections.ts), never names a service.
- A Member connects a service from **Training**, then **Connections**: they fill in the fields the Connector asks for, such as an email address and a password. The Connector signs in and returns what lets it call the service again, such as a refresh token. That is a Connection.
- The core seals what the Connector keeps with AES-256-GCM under `CONNECTOR_SEALING_KEY`, bound to that Member and that Connector, before it stores it. The Member's password is never stored unless the service takes nothing else, and is never logged.
- Every 5 minutes the core polls each Connection that is due. The Connector returns the Workouts since its last poll, at most 100 at a time, oldest first, with a cursor for the next poll; when the service has more, the Connection is due again at once. Otherwise it is due again after the Connector's own interval.
- Each Workout comes in once, as the Member's own: the core keeps the service's id for it and skips one that Member already has. It goes through the same Training rules as a Workout logged by hand. A Workout those rules refuse, such as one dated in the future or one over 64 KB, is skipped and counted on the Connection until the next poll.
- Each of the service's exercises becomes an Exercise: the catalog's when the Connector names one; else the Family's own it added for that exercise before; else the Family's own of the same name and type; else a new Exercise of the Family's own. A name the Family already uses for another type gets the service's name after it, such as "Row (Tonal)".
- A Connection logs Workouts as its Member, so connecting and every poll need that Member to have Act in Training. Without it, the Connection shows why, and the service is not called until Act comes back. A Member who leaves the Family takes their Connections with them.
- When a poll fails, the Connection shows why and waits twice as long each time, up to a day. A secret the service rotated is kept as soon as the poll returns, so a failure after it never leaves a spent one. A refusal the Connector words for the Member, such as a password that changed, is shown as it is; any other failure shows "The Connector failed; it will try again later" and is logged in full for whoever runs the deployment.
- Disconnecting deletes the Connection and its sealed sign-in. The Workouts it brought in stay.
- Parents see each Connection added or removed, and each batch of Workouts brought in, in the Activity.

## Turn Connectors on

A deployment uses only the Connectors it names, so a fork turns on what its Family uses.

1. Make the sealing key and give it to the deployment. The script hands the key to `npx convex` on its stdin, so it never shows in a terminal or a command line:

   ```sh
   node scripts/connectors/sealing-key.mjs env set --deployment <production deployment name>
   ```

   Give the previews a key of their own:

   ```sh
   node scripts/connectors/sealing-key.mjs env default set --type preview --deployment <production deployment name>
   ```

   A new key leaves every sealed sign-in unopenable: each Connection then asks its Member to disconnect and connect again. Connecting refuses, before anyone signs in to a service, while the key is missing or not 32 bytes.

2. Name the Connectors to turn on, by id, comma-separated:

   ```sh
   npx convex env set CONNECTORS <id>,<id> --deployment <production deployment name>
   ```

   An id that names no Connector is logged with the list of Connectors there are, and left off; the others work. Unset, the Connections page says no Connectors are turned on.

## Tonal

The Tonal Connector (`tonal`, in [`convex/connectors/tonal/`](../../convex/connectors/tonal/)) brings a Member's Tonal workouts in every hour, from their first.

- It uses Tonal's own private API, the one Tonal's apps call, which Tonal does not document and may change. A change shows on each Connection as a failure, logged for whoever runs the deployment.
- The Member signs in with their Tonal email and password once. The password goes to Tonal's sign-in and nowhere else; what is kept is the refresh token it gives, sealed, and each poll trades it for a fresh one. Signing in with the password on every poll would sign the Member's phone and trainer out of Tonal, which keeps few sessions per account.
- Each Tonal movement is an Exercise done on the Tonal (equipment `tonal`). The barbell lifts StrongLifts names are the catalog's; the rest become the Family's own. Tonal counts pounds per arm; a movement that pulls both arms at once is brought in at their sum, as the trainer's dial shows it. A Program's weights are kept per equipment, so a squat on the Tonal does not move the barbell squat.
- A workout Tonal gives a title keeps it; the others are named for their kind, such as "Free Lift".
- It does not yet send Program workouts to the Tonal.

To turn it on, add `tonal` to `CONNECTORS` once `CONNECTOR_SEALING_KEY` is set.

## Write a Connector

1. Add a folder under `convex/connectors/` with a module that exports a `Connector`:
   - `id`, `name` and `area` (`"training"`).
   - `signIn`: the fields the Member fills in. A field with `secret: true` shows as a password field.
   - `arrives`: how often to poll, in minutes, at least 15; a Connector that asks for less is logged and left off.
   - `connect(fields)`: signs in and returns the account to show, the secret to keep and, if it has one, the first cursor.
   - `poll(secret, cursor, limit)`: returns at most `limit` Workouts, oldest first, each with the service's own id for that Member, and the cursor just after the last one; `more: true` when the service has more. It returns a new secret when the service rotated it.
2. Throw `ConnectorRefusal` with words a Member can act on when the service refuses, such as a wrong password. Any other error is treated as a fault.
3. Give each exercise in a Workout as the service names it: its id there, its name, its type (how a Set of it is recorded) and its equipment. Add `catalogId` where it is an Exercise of the bundled catalog, [`convex/lib/exerciseLibrary/exercises.json`](../../convex/lib/exerciseLibrary/exercises.json), under another name, so its history joins the catalog's.
4. Add it to `ALL_CONNECTORS` in [`convex/connectors/index.ts`](../../convex/connectors/index.ts).
5. Test it against recorded responses, never the live service, and drive the core with it as [`connections.test.ts`](../../convex/connections.test.ts) drives its fake Connector.
