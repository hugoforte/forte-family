import { Link } from "react-router-dom";

export function NotFound() {
  return (
    <section className="space-y-3 pt-4">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="inline-flex min-h-11 items-center text-brand-700 underline">
        Go home
      </Link>
    </section>
  );
}
