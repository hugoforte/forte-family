import { ConvexError } from "convex/values";

// Email addresses are matched without regard to case or surrounding space.
// Only ASCII letters are folded: toLowerCase() would also fold look-alikes
// such as the Kelvin sign into "k", letting a different mailbox match.
export function normalizeEmail(raw: string): string {
  return raw.trim().replace(/[A-Z]/g, (c) => c.toLowerCase());
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// These throw ConvexError: a deployment in production replaces a plain
// Error's message with "Server Error", and the Parent needs to read these.
// The address stays out of the message, since Convex logs thrown errors.
export function requireValidEmail(raw: string): string {
  const email = normalizeEmail(raw);
  if (!EMAIL_SHAPE.test(email)) throw new ConvexError("That is not an email address");
  return email;
}

export function requireName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0) throw new ConvexError("A name is required");
  if (name.length > 80) throw new ConvexError("A name is at most 80 characters");
  return name;
}
