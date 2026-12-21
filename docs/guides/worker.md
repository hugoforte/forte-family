# The Worker

How AI Work runs. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0006](../adr/0006-ai-runs-on-a-worker-the-family-controls.md).

## How it works

- The deployment never calls a model. It queues AI Work, each piece acting for one Member's Agent or for the Family Agent and holding only what that Agent may see.
- The Worker, [`scripts/worker/worker.mjs`](../../scripts/worker/worker.mjs), runs on a machine the Family controls. Every few seconds it asks the deployment for the next piece (`POST /worker/take`), runs it on an OpenAI-compatible model and writes the result back (`POST /worker/result`). It only dials out, so nothing reaches into the home network.
- Its key can do only those two things. The deployment keeps the key's SHA-256, never the key.
- A piece the Worker took but did not finish within 10 minutes is handed out again; after 3 tries it fails with a reason. Only the newest try's result is kept: a late one from an earlier try is refused (409).
- The deployment keeps only a result that fits its kind of AI Work; it refuses anything else (400), and the Worker then sends the refusal back as the piece's error so Parents see why. The Worker gives a model 5 minutes to answer, and calls an empty answer an error.
- While AI Work waits and the Worker has not asked for any in 5 minutes, every Parent sees a notice at the top of every page. Everything else keeps working.
- On the Family page, **Check the Worker** queues a small piece that asks the model for one word, and shows the model's answer and how long it took. Each later slice adds its own kinds of AI Work.
- Until `WORKER_TOKEN_SHA256` is set, the Family page says no Worker is set up, offers no check, and no Parent sees the notice.
- When a Parent removes a Member, that Member's AI Work fails and never reaches a model.

## Set it up

1. Make a key and its SHA-256, on the machine that will run the Worker:

   ```sh
   node -e "const c=require('crypto');const k=c.randomBytes(32).toString('base64url');console.log('WORKER_TOKEN='+k);console.log('WORKER_TOKEN_SHA256='+c.createHash('sha256').update(k).digest('hex'))"
   ```

   Keep `WORKER_TOKEN` on that machine only, where the Worker reads it; it is a secret.

2. Give the deployment the SHA-256 (not a secret, but nothing else needs it):

   ```sh
   npx convex env set WORKER_TOKEN_SHA256 <hex> --deployment <production deployment name>
   ```

3. Run the Worker with Node 22 or later, from a checkout of this repository, with these environment variables:

   | Variable | What |
   |---|---|
   | `FORTE_FAMILY_URL` | The deployment's HTTP actions URL, `https://<deployment>.convex.site` |
   | `WORKER_TOKEN` | The key from step 1 |
   | `AI_BASE_URL` | An OpenAI-compatible endpoint, such as `http://localhost:11434/v1` for a local model, or a cloud provider's |
   | `AI_MODEL` | The model to use |
   | `AI_API_KEY` | The endpoint's key, if it needs one |
   | `POLL_SECONDS` | How often to ask when nothing waits, in seconds above 0; 10 by default |

   ```sh
   node scripts/worker/worker.mjs
   ```

   To run one kind on another model, append the kind to a variable's name: `AI_MODEL_CHECK_WORKER`, `AI_BASE_URL_CHECK_WORKER`, `AI_API_KEY_CHECK_WORKER`. A kind with its own `AI_BASE_URL_…` gets only its own `AI_API_KEY_…`, never the default key.

4. Keep it running with the machine's own service manager (a systemd unit, a launchd agent, a Windows scheduled task), and press **Check the Worker** on the Family page. Ctrl+C or SIGTERM stops it after the piece it is running; a second one stops it at once, and that piece is handed out again later.

To replace the key, repeat steps 1 and 2 and restart the Worker. Without `WORKER_TOKEN_SHA256` the endpoints answer 404 and no Worker can connect, as on preview deployments.
