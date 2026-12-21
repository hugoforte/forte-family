# Connectors

How outside services bring their data in. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0011](../adr/0011-outside-services-plug-in-as-connectors.md).

## How it works

- A Connector reaches one outside service, such as a training app. It lives in its own folder under [`convex/connectors/`](../../convex/connectors/) and implements the interface in [`types.ts`](../../convex/connectors/types.ts). The core, [`convex/connections.ts`](../../convex/connections.ts), never names a service.
- A Member connects a service from **Training**, then **Connections**: they fill in the fields the Connector asks for, such as an email address and a password. The Connector signs in and returns what lets it call the service again, such as a refresh token. That is a Connection.
- The core seals what the Connector keeps with AES-256-GCM under `CONNECTOR_SEALING_KEY`, bound to that Member and that Connector, before it stores it. The Member's password is never stored unless the service takes nothing else, and is never logged.
- Every 5 minutes the core polls each Connection that is due. The Connector returns the Workouts since its last poll, at most 100 at a time, oldest first, with a cursor for the next poll; when the service has more, the Connection is due again at once. Otherwise it is due again after the Connector's own interval.
- Each Workout comes in once, as the Member's own: the core keeps the service's id for it and skips one it already has. It goes through the same Training rules as a Workout logged by hand. A Workout those rules refuse, such as one with an Exercise the catalog lacks, is skipped and counted on the Connection.
- A Connection logs Workouts as its Member, so connecting and every poll need that Member to have Act in Training. Without it, the Connection shows why and stops bringing anything in.
- When a poll fails, the Connection shows why and waits twice as long each time, up to a day. A refusal the Connector words for the Member, such as a password that changed, is shown as it is; any other failure shows "The Connector failed; it will try again later" and is logged in full for whoever runs the deployment.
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

   A new key leaves every sealed sign-in unopenable: each Connection then shows "A sealed sign-in did not open", and its Member connects again.

2. Name the Connectors to turn on, by id, comma-separated:

   ```sh
   npx convex env set CONNECTORS <id>,<id> --deployment <production deployment name>
   ```

   An id that names no Connector stops every poll and every connect with an error that lists the Connectors there are. Unset, the Connections page says no Connectors are turned on.

## Write a Connector

1. Add a folder under `convex/connectors/` with a module that exports a `Connector`:
   - `id`, `name` and `area` (`"training"`).
   - `signIn`: the fields the Member fills in. A field with `secret: true` shows as a password field.
   - `arrives`: how often to poll, in minutes.
   - `connect(fields)`: signs in and returns the account to show, the secret to keep and, if it has one, the first cursor.
   - `poll(secret, cursor, limit)`: returns at most `limit` Workouts, oldest first, each with the service's own id, and the cursor just after the last one; `more: true` when the service has more. It returns a new secret when the service rotated it.
2. Throw `ConnectorRefusal` with words a Member can act on when the service refuses, such as a wrong password. Any other error is treated as a fault.
3. Map each of the service's exercises to the id of its Exercise in the bundled catalog, [`convex/lib/exerciseLibrary/exercises.json`](../../convex/lib/exerciseLibrary/exercises.json). A Workout with an Exercise the catalog lacks is skipped and counted on the Connection.
4. Add it to `ALL_CONNECTORS` in [`convex/connectors/index.ts`](../../convex/connectors/index.ts).
5. Test it against recorded responses, never the live service, and drive the core with it as [`connections.test.ts`](../../convex/connections.test.ts) drives its fake Connector.
