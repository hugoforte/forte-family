// @ts-check
// Lets one run of local.mjs at a time go on, on this machine: two of them would
// want the same ports, and in one checkout the same folder, which each deletes.
import { once } from "node:events";
import { createServer } from "node:net";

/** A port that a run holds and that nothing talks to. */
const LOCK_PORT = 3212;

/**
 * Takes the turn until this program ends or closes what it gets, or throws when
 * another run has it. The system gives a port to one program only, also when two
 * ask at the same moment, and takes it back when that program ends in any way. So
 * a run that was killed blocks nobody.
 */
export async function takeTurn(port = LOCK_PORT) {
  const lock = createServer((socket) => socket.destroy()).listen({ port, host: "127.0.0.1", exclusive: true });
  try {
    await once(lock, "listening");
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EADDRINUSE") throw error;
    throw new Error(`Another run of the browser tests is going on here, or something else has port ${port}. Wait for its end.`);
  }
  return lock;
}
