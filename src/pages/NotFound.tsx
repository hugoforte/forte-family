import { Link } from "react-router-dom";

export function NotFound() {
  return (
    <section className="page gap-3">
      <div className="page-head">
        <h1>Page not found</h1>
      </div>
      <Link to="/" className="text-link">
        Go home
      </Link>
    </section>
  );
}
