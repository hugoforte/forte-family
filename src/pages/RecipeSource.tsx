import { siteOf } from "../../convex/lib/pageLink";

// The page that a Recipe is from, by the name of its site. That site hears nothing of
// this app.
export const RecipeSource = ({ link }: { link: string }) => (
  <a href={link} target="_blank" rel="noopener noreferrer" className="btn btn-quiet btn-accent btn-inline">
    From {siteOf(link)}
  </a>
);
