import { NavLink } from "react-router-dom";

// Workouts and Connections are one tab, with one page each, as Chores and
// Rewards are.
export function TrainingNav() {
  return (
    <nav aria-label="Workouts and Connections" className="seg">
      <NavLink to="/training" end>
        Workouts
      </NavLink>
      <NavLink to="/training/connections">Connections</NavLink>
    </nav>
  );
}
