import { afterEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import { logCaught, userMessage } from "./errors";

afterEach(() => vi.restoreAllMocks());

describe("logCaught", () => {
  const logged = (error: unknown) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    log.mockClear();
    logCaught(error, { componentStack: "\n    at Tasks" });
    return log.mock.calls;
  };
  const line = (what: string) => [[`A part of the app could not be shown: ${what}`, "\n    at Tasks"]];

  it("names the request that failed in the backend, and nothing after that", () => {
    const error = new Error("[CONVEX Q(tasks:list)] [Request ID: 0123abc] Server Error\nUncaught Error: Kim's surprise");
    expect(logged(error)).toEqual(line("[CONVEX Q(tasks:list)] [Request ID: 0123abc] Server Error"));
  });

  it("writes nothing of a refusal, or of a text that could not be read", () => {
    expect(logged(new ConvexError("Kim Marlowe has no Access"))).toEqual(line("ConvexError"));
    expect(logged(new SyntaxError('Unexpected token \'K\', "Kim\'s surprise" is not valid JSON'))).toEqual(line("SyntaxError"));
    expect(logged("Kim's surprise")).toEqual(line("string"));
  });
});

describe("userMessage", () => {
  it("shows what the backend explained", () => {
    expect(userMessage(new ConvexError("A Member with that email address already exists"))).toBe(
      "A Member with that email address already exists",
    );
  });

  it("hides the details of anything else", () => {
    expect(userMessage(new Error("[CONVEX M(members:add)] [Request ID: abc] Server Error"))).toBe(
      "Something went wrong. Try again.",
    );
  });
});
