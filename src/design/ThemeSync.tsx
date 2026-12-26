import { useLayoutEffect } from "react";
import { knownTheme, themeFor } from "../../convex/lib/themes";
import { showThemeFromNowOn } from "../lib/look";

// Shows the theme the backend has for this Member, also when it changes on
// another device, and keeps it on this one for the next first paint. While
// the Family is loading, a Member who picked none keeps what is shown.
export function ThemeSync({ own, family }: { own: string | undefined; family: { theme?: string } | null | undefined }) {
  const theme = family === undefined ? knownTheme(own) : themeFor(own, family?.theme);
  useLayoutEffect(() => {
    if (theme) showThemeFromNowOn(theme);
  }, [theme]);
  return null;
}
