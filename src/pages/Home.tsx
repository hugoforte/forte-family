import { Link } from "react-router-dom";
import type { Doc } from "../../convex/_generated/dataModel";

export function Home({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page gap-4">
      <div className="page-head gap-4">
        <h1>Hi, {viewer.name.split(" ")[0]}</h1>
        <p className="lede">Chores are here. Calendar, Tasks and more arrive slice by slice.</p>
      </div>
      <Link to="/notifications" className="link-row short">
        Notifications on this device
      </Link>
    </section>
  );
}
