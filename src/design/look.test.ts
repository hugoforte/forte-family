// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postcss, { type Rule } from "postcss";
import tailwindcss from "tailwindcss";
import { describe, expect, it } from "vitest";

// A theme is a stylesheet over the classes in parts.css, so a screen must
// leave its look to them. Tailwind stays for the layout inside a screen.

const SRC = path.resolve("src");
const PARTS = readFileSync(path.join(SRC, "design/parts.css"), "utf8");
const screens = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
  .map((file) => ({ file: file.replaceAll("\\", "/"), code: readFileSync(path.join(SRC, file), "utf8") }));

// The look: color, border, radius, shadow and type.
const LOOK = /^(color|background(-color|-image)?|border(?!-(collapse|spacing)).*|outline.*|box-shadow|fill|stroke|font-.*|letter-spacing|text-decoration.*|opacity)$/;
// Hides an element from sight; the border it sets is none.
const HIDDEN = "sr-only";
// A color written out, wherever it is written.
const COLOR = /#[0-9a-f]{3,8}\b|\b(rgb|rgba|hsl|hsla|oklch|lab|lch|color-mix)\(/i;

const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const quoted = (code: string) => [...code.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map(([, a, b, c]) => a ?? b ?? c).join(" ");

// What a screen puts in className: of a part worked out as it runs, what it
// may come to.
const classesIn = (code: string) =>
  [...code.matchAll(/className="([^"]*)"|className=\{`([^`]*)`\}/g)].flatMap(([, plain, template]) =>
    (plain ?? template.replace(/\$\{([^}]*)\}/g, (_, expression: string) => ` ${quoted(expression)} `)).split(/\s+/).filter(Boolean),
  );

// The classes Tailwind makes for this code, with its own colors, and the
// properties each one sets.
async function utilitiesIn(code: string): Promise<Map<string, string[]>> {
  const { root } = await postcss([tailwindcss({ content: [{ raw: code, extension: "tsx" }], corePlugins: { preflight: false } })]).process("@tailwind utilities", { from: undefined });
  const found = new Map<string, string[]>();
  root.walkRules((rule: Rule) => {
    const props: string[] = [];
    rule.walkDecls((d) => void (d.prop.startsWith("--") || props.push(d.prop)));
    const name = /^\.((?:\\.|[^\s:>.\\])+)/.exec(rule.selector)?.[1].replaceAll("\\", "") ?? rule.selector;
    found.set(name, [...(found.get(name) ?? []), ...props]);
  });
  return found;
}

async function lookIn(code: string): Promise<string[]> {
  // Any string may end up in className, not only one written there.
  const utilities = await utilitiesIn(quoted(withoutComments(code)));
  return [
    ...[...utilities].filter(([name, props]) => name !== HIDDEN && props.some((p) => LOOK.test(p))).map(([name]) => name),
    ...[...withoutComments(code).matchAll(new RegExp(COLOR, "gi"))].map(([color]) => color),
  ];
}

describe("the look of a screen", () => {
  it("finds a fixed look, also behind a width or a state", async () => {
    const code = '<p style={{ color: "#fff" }} className="flex min-w-0 bg-white hover:text-red-700 min-[700px]:rounded-lg text-[#123456] dark:shadow-sm font-medium" />';
    expect((await lookIn(code)).sort()).toEqual(["#123456", "#fff", "bg-white", "dark:shadow-sm", "font-medium", "hover:text-red-700", "min-[700px]:rounded-lg", "text-[#123456]"].sort());
  });

  it.each(screens)("is not fixed in $file", async ({ code }) => {
    expect(await lookIn(code)).toEqual([]);
  });

  it.each(screens)("comes from classes that exist, in $file", async ({ code }) => {
    const used = classesIn(code);
    const utilities = await utilitiesIn(used.join(" "));
    const parts = new Set([...PARTS.matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name));
    expect(used.filter((name) => !parts.has(name) && !utilities.has(name))).toEqual([]);
  });

  it("takes every color of a part from a token", () => {
    const [tokens, parts] = [PARTS.slice(0, PARTS.indexOf("@layer components")), PARTS.slice(PARTS.indexOf("@layer components"))];
    expect(tokens).toMatch(COLOR);
    const fixed: string[] = [];
    postcss.parse(parts).walkDecls((d) => void (COLOR.test(d.value.replaceAll(/color-mix\(in srgb, var\(--ff-[\w-]+\) \d+%, (transparent|var\(--ff-[\w-]+\))\)/g, "")) && fixed.push(`${d.prop}: ${d.value}`)));
    expect(fixed).toEqual([]);
  });
});
