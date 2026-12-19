import { ConvexError } from "convex/values";

// The text to show for a failed change. The backend throws ConvexError for
// what a Member can act on; anything else is a fault whose details stay out
// of the page (production replaces them with "Server Error" anyway).
export function userMessage(err: unknown): string {
  if (err instanceof ConvexError && typeof err.data === "string") return err.data;
  return "Something went wrong. Try again.";
}
