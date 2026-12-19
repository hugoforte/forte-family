// Email addresses are matched without regard to case or surrounding space.
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requireValidEmail(raw: string): string {
  const email = normalizeEmail(raw);
  if (!EMAIL_SHAPE.test(email)) {
    throw new Error(`Not an email address: "${raw}"`);
  }
  return email;
}

export function requireName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0) throw new Error("A name is required");
  if (name.length > 80) throw new Error("A name is at most 80 characters");
  return name;
}
