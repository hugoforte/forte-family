# The Worker

How AI Work runs. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0006](../adr/0006-ai-runs-on-a-worker-the-family-controls.md).

## How it works

- The deployment never calls a model. It queues AI Work, each piece acting for one Member's Agent or for the Family Agent and holding only what that Agent may see.
- The Worker, [`scripts/worker/worker.mjs`](../../scripts/worker/worker.mjs), runs on a machine the Family controls. Once a minute, and at once after each piece, it asks the deployment for the next piece (`POST /worker/take`), runs it on an OpenAI-compatible model and writes the result back (`POST /worker/result`). It only dials out, so nothing reaches into the home network.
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
   | `AI_BASE_URL` | An OpenAI-compatible endpoint, such as `http://127.0.0.1:11434/v1` for a local model with Ollama, or a cloud provider's |
   | `AI_MODEL` | The model to use |
   | `AI_API_KEY` | The endpoint's key, if it needs one |
   | `POLL_SECONDS` | How often to ask when nothing waits, in seconds above 0; 60 by default. Each ask is two calls of the Convex team's monthly 1,000,000 on the free plan, so one every 10 seconds takes half of them |

   ```sh
   node scripts/worker/worker.mjs
   ```

   To run one kind on another model, append the kind to a variable's name: `AI_MODEL_CHECK_WORKER`, `AI_BASE_URL_CHECK_WORKER`, `AI_API_KEY_CHECK_WORKER`. A kind with its own `AI_BASE_URL_…` gets only its own `AI_API_KEY_…`, never the default key.

4. Keep it running with the machine's own service manager (a systemd unit, a launchd agent, a Windows scheduled task, as below), and press **Check the Worker** on the Family page. Ctrl+C or SIGTERM stops it after the piece it is running; a second one stops it at once, and that piece is handed out again later.

To replace the key, repeat steps 1 and 2, put the new key where the Worker reads it, and restart the Worker. Without `WORKER_TOKEN_SHA256` the endpoints answer 404 and no Worker can connect, as on preview deployments.

### On Windows

[`scripts/worker/windows`](../../scripts/worker/windows) keeps the Worker running from when you log on, with no administrator rights:

1. Write the variables from step 3 to `%LOCALAPPDATA%\forte-family-worker\worker.env`, one `NAME=value` per line, as UTF-8 without a byte order mark (Node misreads anything else). It holds the key, so it stays outside any checkout. In Windows PowerShell:

   ```powershell
   $dir = "$env:LOCALAPPDATA\forte-family-worker"; New-Item -ItemType Directory -Force $dir | Out-Null
   [IO.File]::WriteAllLines("$dir\worker.env", @('FORTE_FAMILY_URL=https://<deployment>.convex.site', 'WORKER_TOKEN=<key>', 'AI_BASE_URL=http://127.0.0.1:11434/v1', 'AI_MODEL=<model>'))
   ```

2. Clone this repository into that folder, kept for the Worker alone, register the task from that clone, and start it. Windows runs no scripts by default, so the registration gets `-ExecutionPolicy Bypass` for that one run; the machine's policy stays as it is:

   ```powershell
   git clone https://github.com/hugoforte/forte-family "$env:LOCALAPPDATA\forte-family-worker\forte-family"
   powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\forte-family-worker\forte-family\scripts\worker\windows\Register-WorkerTask.ps1"
   Start-ScheduledTask -TaskName 'ForteFamily Worker'
   ```

How it runs:

- `Start-Worker.ps1` brings the clone to `origin/main`, starts the Worker, and starts it again a minute after it stops. Once a day it restarts it to run what is on `main`. When GitHub cannot be reached it runs the clone as it is. Each run executes what is on `main` with your rights, so the Worker is only as safe as the repository.
- It writes what it does to `start.log`, and the Worker's output to `worker.log` and `worker.err.log`, all beside `worker.env`. A problem with `worker.env`, Node or Git stops it, with the reason in `start.log`. `worker.env` alone sets the Worker's variables: the same names set in your environment are ignored.
- `Register-WorkerTask.ps1 -Check` (run the same way, with `-Check` after the path) says whether the task is registered as it should be and whether the Worker could start.
- To restart the Worker, for a new key say, run `Stop-ScheduledTask -TaskName 'ForteFamily Worker'`, then `Start-ScheduledTask -TaskName 'ForteFamily Worker'`. The new start stops the Worker the old one left behind.
- A fork clones its own repository in step 2: the Worker follows the clone's `origin`.
- `Invoke-Pester scripts/worker/windows` (Pester 5 or later) tests the checks behind `-Check`; CI does not run it.

For a local model with [Ollama](https://ollama.com), use `AI_BASE_URL=http://127.0.0.1:11434/v1` (Ollama listens on 127.0.0.1; `localhost` can resolve to `::1` first). Ollama starts at logon by itself. On Windows, `Start-Worker.ps1` also checks its server every minute: once it has not answered for 20 seconds, the script starts Ollama's app, or `ollama serve` when the app runs without its server (logs in `ollama-<time>.log` beside `worker.env`). What it starts outlives the task, so to quit Ollama for good, stop the task first. If its GPU support fails on an older graphics driver, the user environment variable `OLLAMA_LLM_LIBRARY=cpu` makes it use the processor.
