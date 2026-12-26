import { readdirSync, readFileSync } from "node:fs";
import postcss, { type AtRule, type Rule } from "postcss";
import { afterEach, describe, expect, it } from "vitest";

// What came of an action is a .form-msg with a second class that says which,
// and a theme styles both. The style of the second must be the one that shows.

const FOLDER = "src/design/themes";

const PARTS = [
  { part: ".status-msg", html: `<p class="form-msg status-msg">Saved.</p>` },
  { part: ".lost-msg", html: `<p class="form-msg status-msg lost-msg">Not saved.</p>` },
  { part: ".alert-msg", html: `<p class="form-msg alert-msg">Cannot save.</p>` },
  { part: ".notice a", html: `<p class="notice"><a class="py-3.5" href="/family">Family</a></p>` },
];

// How heavy a selector is: 100 for each class, 1 for each element. An :is() or
// a :not() weighs as much as the heaviest in it, whichever one matched.
function weightOf(selector: string): number {
  let inner = 0;
  const outer = selector.replace(/:(is|not|has)\(((?:[^()]|\([^()]*\))*)\)/g, (_, __, list: string) => {
    inner += Math.max(...postcss.list.comma(list).map(weightOf));
    return "";
  });
  const count = (pattern: RegExp) => outer.match(pattern)?.length ?? 0;
  return inner + 100 * count(/\.[a-z]|\[|:[a-z]/g) + count(/(^|[\s>+~])[a-z]/g);
}

it("weighs a selector as a browser does", () => {
  expect(weightOf(`html[data-ff-theme="rooms"] .notice a`)).toBe(202);
  expect(weightOf(`html[data-ff-theme="rooms"] :is(main a:not([class]), .notice a)`)).toBe(203);
  expect(weightOf(`html[data-ff-theme="rooms"] .form-msg:not(.status-msg, .alert-msg)`)).toBe(301);
});

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.ffTheme;
});

describe.each(readdirSync(FOLDER))("the theme %s", (name) => {
  const rules: Rule[] = [];
  postcss.parse(readFileSync(`${FOLDER}/${name}/${name}.css`, "utf8")).walkRules((rule) => {
    if (rule.parent?.type === "root" || (rule.parent as AtRule).params === "not print") rules.push(rule);
  });

  it.each(PARTS)("shows its own color on $part", ({ part, html }) => {
    document.documentElement.dataset.ffTheme = name;
    document.body.innerHTML = `<main>${html}</main>`;
    const element = document.querySelector(part)!;
    for (const prop of ["color", "background"]) {
      const styles = rules
        .filter((rule) => rule.nodes.some((d) => d.type === "decl" && d.prop.replace("-color", "") === prop))
        .flatMap((rule) => rule.selectors.filter((selector) => !selector.includes("::") && element.matches(selector)))
        .map((selector) => ({ selector, weight: weightOf(selector) }));
      const own = styles.filter(({ selector }) => selector.replace(/:not\([^()]*\)/g, "").includes(part)).at(-1);
      // Of two that weigh the same, the later one shows.
      const shown = styles.reduce<(typeof styles)[number] | undefined>((best, style) => (best && best.weight > style.weight ? best : style), undefined);
      if (own) expect(shown?.selector, prop).toBe(own.selector);
    }
  });
});
