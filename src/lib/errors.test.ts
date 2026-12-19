import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { userMessage } from "./errors";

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
