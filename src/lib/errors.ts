import type { ErrorInfo } from "react";
import { ConvexError } from "convex/values";

// The text to show for a failed change. The backend throws ConvexError for
// what a Member can act on; anything else is a fault whose details stay out
// of the page (production replaces them with "Server Error" anyway).
export function userMessage(err: unknown): string {
  if (err instanceof ConvexError && typeof err.data === "string") return err.data;
  return "Something went wrong. Try again.";
}

const OF_THE_BACKEND = /^\[CONVEX [^\]]*\] \[Request ID: \w+\] Server Error/;

// In place of React's own log of what a part of the app threw, which writes all of it: a
// refusal can name a Member, and a text that cannot be read is quoted. Enough stays to look
// for it, and of the backend the number of the request.
export function logCaught(error: unknown, { componentStack }: ErrorInfo): void {
  const kind = error instanceof Error ? error.name : typeof error;
  const request = error instanceof Error && OF_THE_BACKEND.exec(error.message)?.[0];
  console.error(`A part of the app could not be shown: ${request || kind}`, componentStack);
}
