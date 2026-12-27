#!/usr/bin/env node
// @ts-check
// Checks that sign-in-page.mjs shows no secret, whatever comes of the sign-in.
// It runs it against a made-up app and a made-up AuthKit on this machine, with a
// made-up password, code and session, looks for them in all that it prints, and
// takes no file that it leaves. It also checks that each ending is told as what
// it is. Needs Playwright's Chromium, and no account.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_JUDGED, REACHED } from "./sign-in-outcomes.mjs";

const secrets = { password: `password-${randomUUID()}`, code: `code-${randomUUID()}`, session: `session-${randomUUID()}` };
const root = fileURLToPath(new URL("../..", import.meta.url));
const LEFT = ["playwright-report", "test-results"];
// Where Node and Playwright keep the code that they compiled, and nothing of a page.
const CACHES = ["node-compile-cache", "playwright-transform-cache"];

/** @typedef {"in" | "closed" | "stalled" | "human" | "refused" | "busy" | "broken" | "brokenThenClosed" | "misled"} Ending */
/** @type {Record<Ending, { code: number, words: string }>} */
const ENDINGS = {
  in: { code: 0, words: "signed in (" },
  closed: { code: 0, words: NOT_JUDGED.notOpen },
  // AuthKit never answers.
  stalled: { code: 0, words: NOT_JUDGED.notOpen },
  human: { code: 0, words: NOT_JUDGED.noPassword },
  refused: { code: 0, words: NOT_JUDGED.notLetIn },
  busy: { code: 0, words: NOT_JUDGED.notTraded },
  broken: { code: 1, words: REACHED.back },
  brokenThenClosed: { code: 1, words: REACHED.back },
  // The app names a wrong address to come back to, and AuthKit shows an error page.
  misled: { code: 1, words: REACHED.app },
};
const CLIENT_ID = "client_made_up";

/** @param {import("node:http").RequestListener} answer */
async function serve(answer) {
  const server = createServer(answer);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return { server, url: `http://127.0.0.1:${port}` };
}

/** @param {string} body */
const page = (body) => `<!doctype html><title>Made up</title>${body}`;

/** @param {Ending} ending */
async function madeUp(ending) {
  let visits = 0;
  const authkit = await serve((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://authkit");
    if (pathname === "/user_management/authorize") visits++;
    if (ending === "stalled") return;
    req.resume();
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (pathname === "/user_management/authenticate") return res.writeHead(ending === "busy" ? 429 : 200).end(secrets.session);
    res.setHeader("Content-Type", "text/html");
    if (ending === "closed" || ending === "misled" || (ending === "brokenThenClosed" && visits > 1)) return res.writeHead(503).end(page("Out of order"));
    if (pathname === "/password") {
      return res.end(page(ending === "human" ? "Can't verify the user is human" : '<form method="post" action="/done"><input type="password" name="password"><button>Sign in</button></form>'));
    }
    if (pathname === "/done" && ending !== "refused") return res.writeHead(302, { Location: `${app.url}/callback?code=${secrets.code}` }).end();
    res.end(page('<form method="post" action="/password"><input type="email" name="email"><button>Continue with email</button></form>'));
  });
  const app = await serve((req, res) => {
    res.setHeader("Content-Type", "text/html");
    const asks = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: `${app.url}/${ending === "misled" ? "elsewhere" : "callback"}` });
    if (!req.url?.startsWith("/callback")) return res.end(page(`<button onclick="location.assign('${authkit.url}/user_management/authorize?${asks}')">Sign in</button>`));
    // Also shows what it got: a page can end up in what Playwright writes.
    res.end(
      page(`<p id="got"></p><script>
        fetch("${authkit.url}/user_management/authenticate").then(async (answer) => {
          got.textContent = location.search + " " + (await answer.text());
          if ("${ending}" !== "in") return;
          document.body.insertAdjacentHTML("beforeend", '<ul aria-label="Members"><li>Pat Example</li></ul>');
          history.replaceState({}, "", "/family");
        });
      </script>`),
    );
  });
  return { url: app.url, close: () => [app, authkit].forEach(({ server }) => (server.closeAllConnections(), server.close())) };
}

/**
 * Every file in a folder, or none when it is not there.
 * @param {string} folder
 * @returns {string[]}
 */
const filesIn = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => join(folder, name)).filter((path) => statSync(path).isFile()) : []);

// The files in the folders that CI uploads, with when each was written: the tests
// before this one may have left some.
const uploaded = () => LEFT.flatMap((name) => filesIn(join(root, name))).map((path) => `${path} ${statSync(path).mtimeMs}`);

/** @param {Ending} ending */
async function check(ending) {
  const folder = mkdtempSync(join(tmpdir(), "sign-in-check-"));
  const { url, close } = await madeUp(ending);
  try {
    const child = spawn(process.execPath, [join(root, "scripts/e2e/sign-in-page.mjs")], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PLAYWRIGHT_BASE_URL: url,
        E2E_PASSWORD: secrets.password,
        VITE_WORKOS_CLIENT_ID: CLIENT_ID,
        E2E_SIGN_IN_PATIENCE: "3000",
        E2E_SIGN_IN_TIMES: "1",
        TMPDIR: folder,
        TEMP: folder,
        TMP: folder,
      },
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (/** @type {Buffer} */ data) => (output += data));
    const code = await new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
    const faults = [];
    if (code !== ENDINGS[ending].code) faults.push(`ended with ${code}, not ${ENDINGS[ending].code}`);
    if (!output.includes(ENDINGS[ending].words)) faults.push(`did not say "${ENDINGS[ending].words}"`);
    for (const [name, secret] of Object.entries(secrets)) if (output.includes(secret)) faults.push(`shows the ${name} in its output`);
    // Any file at all: a report is packed, so that looking into it finds nothing.
    const files = readdirSync(folder)
      .filter((name) => !CACHES.some((cache) => name.startsWith(cache)))
      .flatMap((name) => [name, ...filesIn(join(folder, name))]);
    if (files.length > 0) faults.push(`leaves ${files.length} files, such as ${files[0]}`);
    // Made up, all of it, so it can be shown.
    if (faults.length > 0) console.error(`${ending}: ${faults.join(", ")}. Its output:\n${output}`);
    else console.log(`${ending}: told as it is, no secret in it, and no file left`);
    return faults.length === 0;
  } finally {
    close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const endings = /** @type {Ending[]} */ (Object.keys(ENDINGS));
const isFine = [];
const before = new Set(uploaded());
for (let i = 0; i < endings.length; i += 3) isFine.push(...(await Promise.all(endings.slice(i, i + 3).map(check))));
const left = uploaded().filter((file) => !before.has(file));
if (left.length > 0) console.error(`It leaves ${left.length} files where CI uploads from, such as ${left[0]}`);
process.exitCode = isFine.every(Boolean) && left.length === 0 ? 0 : 1;
