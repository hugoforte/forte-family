import { NavLink } from "react-router-dom";

// The two pages of Tasks that share a bar, as Chores and Rewards do.
export function TasksNav() {
  return (
    <nav aria-label="Tasks and Projects" className="seg">
      <NavLink to="/tasks" end>
        Tasks
      </NavLink>
      <NavLink to="/tasks/projects">Projects</NavLink>
    </nav>
  );
}

// Of a Project's color, always beside its name in words: the dot of a calendar.
export { CalendarDot as ProjectDot } from "./calendarUi";
