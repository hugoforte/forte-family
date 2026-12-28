import { NavLink } from "react-router-dom";

// The three pages of Food that share a bar, as Tasks and Projects do.
export function FoodNav() {
  return (
    <nav aria-label="Pages of Food" className="seg seg-pages">
      <NavLink to="/food/shopping">Shopping List</NavLink>
      <NavLink to="/food/plan">Meal Plan</NavLink>
      <NavLink to="/food/recipes">Recipes</NavLink>
    </nav>
  );
}
