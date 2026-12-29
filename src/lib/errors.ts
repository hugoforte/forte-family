import type { ErrorInfo } from "react";
import { ConvexError } from "convex/values";

// The text to show for a failed change. The backend throws ConvexError for
// what a Member can act on; anything else is a fault whose details stay out
// of the page (production replaces them with "Server Error" anyway).
export function userMessage(err: unknown): string {
  if (err instanceof ConvexError && typeof err.data === "string") return err.data;
  return "Something went wrong. Try again.";
}

// Whether it is the backend's word to a page that is older than an update. What stands in “”
// is a name that somebody typed.
export const saysToLoadAgain = (said: string | null): boolean => /load the page again|close the app(,| and) open it again|close it and open it again/i.test((said ?? "").replace(/“[^”]*”/g, ""));

const OF_THE_BACKEND = /^\[CONVEX [^\]]*\] \[Request ID: \w+\] Server Error/;

// What a log says of an error, and not its message: a refusal can name a Member, and a text
// that cannot be read is quoted. Enough stays to look for it, and of the backend the number
// of the request.
export function whatFailed(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  return OF_THE_BACKEND.exec(error.message)?.[0] ?? error.name;
}

// In place of React's own log of what a part of the app threw, which writes all of it.
export function logCaught(error: unknown, { componentStack }: ErrorInfo): void {
  console.error(`A part of the app could not be shown: ${whatFailed(error)}`, componentStack);
}
