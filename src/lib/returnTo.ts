// Where to go after sign-in: a path on this site, else Home. The value comes
// back from the sign-in redirect, so anything that could leave the site
// (a full URL, or "//host", which browsers read as one) is refused.
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return "/";
  }
  return value === "/callback" ? "/" : value;
}
