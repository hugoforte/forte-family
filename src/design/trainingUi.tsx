import { NavLink } from "react-router-dom";

// Workouts and Connections are one tab, with one page each, as Chores and
// Rewards are.
export function TrainingNav() {
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex min-h-11 flex-1 items-center justify-center rounded-md text-sm font-medium ${isActive ? "bg-white text-brand-700 shadow-sm" : "text-stone-600"}`;
  return (
    <nav aria-label="Workouts and Connections" className="flex gap-1 rounded-lg bg-stone-100 p-1">
      <NavLink to="/training" end className={link}>
        Workouts
      </NavLink>
      <NavLink to="/training/connections" className={link}>
        Connections
      </NavLink>
    </nav>
  );
}
