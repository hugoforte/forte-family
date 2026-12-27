import { NavLink } from "react-router-dom";

// The two pages of Food that share a bar, as Tasks and Projects do.
export function FoodNav() {
  return (
    <nav aria-label="Shopping List and Recipes" className="seg">
      <NavLink to="/food/shopping">Shopping List</NavLink>
      <NavLink to="/food/recipes">Recipes</NavLink>
    </nav>
  );
}
