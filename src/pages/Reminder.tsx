import { Link, Navigate } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

// What a Reminder of a Dose opens. The address says nothing of Health, and
// neither does this page: on a shared tablet, someone else may be signed in
// than the Reminder was for. Only a Member with Reminders of their own goes on
// to their Medications.
export function Reminder() {
  const hasReminders = useQuery(api.health.hasReminders, {});
  if (hasReminders === undefined) return <p role="status" className="meta">Loading…</p>;
  if (hasReminders) return <Navigate to="/health/medications" replace />;
  return (
    <section className="page gap-3">
      <div className="page-head gap-6">
        <h1>Reminder</h1>
        <p className="lede">There is nothing here for you now. A Reminder is for one Member, who may use this device too.</p>
      </div>
      <Link to="/" className="text-link">
        Go home
      </Link>
    </section>
  );
}
