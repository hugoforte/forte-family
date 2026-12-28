import { Link } from "react-router-dom";
import type { ToShare } from "../lib/sharing";

// To the form that shares it, beside a record or a kind of a Member's own. A
// Parent has none beside a Child's: the Child asks.
export const ShareLink = ({ about, name, isInline = false }: { about: ToShare; name: string; isInline?: boolean }) => (
  <Link to="/health/share" state={about} aria-label={`Share ${name}`} className={isInline ? "btn btn-quiet btn-inline" : "btn btn-quiet btn-accent"}>
    Share
  </Link>
);
