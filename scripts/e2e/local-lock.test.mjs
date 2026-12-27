import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, it } from "vitest";
import { takeTurn } from "./local-lock.mjs";

/** A port that nothing has. */
async function freePort() {
  const server = await takeTurn(0);
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Another program that asks for the turn, says what came of it, and keeps it. @param {number} port */
function startRun(port) {
  const script = `import(${JSON.stringify(new URL("./local-lock.mjs", import.meta.url).href)})
    .then(({ takeTurn }) => takeTurn(${port}))
    .then(() => console.log("has it"), () => console.log("refused"));`;
  const run = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  return { run, said: once(run.stdout.setEncoding("utf8"), "data").then(([text]) => text.trim()) };
}

it("of runs that start in the same moment, one goes on", async () => {
  const port = await freePort();
  const runs = [startRun(port), startRun(port), startRun(port)];
  try {
    expect((await Promise.all(runs.map(({ said }) => said))).sort()).toEqual(["has it", "refused", "refused"]);
    await expect(takeTurn(port)).rejects.toThrow(/^Another run of the browser tests is going on here/);
  } finally {
    for (const { run } of runs) run.kill("SIGKILL");
  }
});

it("a run that was killed does not block the next one", async () => {
  const port = await freePort();
  const { run, said } = startRun(port);
  expect(await said).toBe("has it");
  run.kill("SIGKILL");
  await once(run, "exit");
  await new Promise(async (resolve) => (await takeTurn(port)).close(resolve));
});
