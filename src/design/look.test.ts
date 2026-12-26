// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postcss, { type Rule } from "postcss";
import tailwindcss from "tailwindcss";
import { parseAst } from "vite";
import { describe, expect, it } from "vitest";

// A theme is a stylesheet over the classes in parts.css, so a screen must
// leave its look to them. Tailwind stays for the layout inside a screen.

const SRC = path.resolve("src");
const PARTS = readFileSync(path.join(SRC, "design/parts.css"), "utf8");
// Tailwind reads the classes in a .ts file too.
const screens = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !/(\.test\.tsx?|\.d\.ts)$/.test(file))
  .map((file) => ({ file: file.replaceAll("\\", "/"), code: readFileSync(path.join(SRC, file), "utf8") }));

// The look: color, border, radius, shadow and type.
const LOOK = /^(color|(accent|caret)-color|background(-color|-image)?|border(?!-(collapse|spacing)).*|outline.*|box-shadow|text-shadow|(backdrop-)?filter|fill|stroke|font-.*|line-height|letter-spacing|text-decoration.*|opacity)$/;
// Hides an element from sight; the border it sets is none.
const HIDDEN = "sr-only";
// A color written out, wherever it is written.
const COLOR = /#[0-9a-f]{3,8}\b|\b(rgb|rgba|hsl|hsla|oklch|lab|lch|color-mix)\(/i;

type Node = { type: string; [key: string]: unknown };
const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === "string";

function nodesIn(code: string): Node[] {
  const found: Node[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (isNode(value)) {
      found.push(value);
      Object.values(value).forEach(visit);
    }
  };
  visit(parseAst(code, { lang: "tsx" }).body);
  return found;
}

const textOf = (node: Node): string | null => {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return node.type === "TemplateElement" ? (node.value as { raw: string }).raw : null;
};

const attributes = (code: string) =>
  nodesIn(code)
    .filter((node) => node.type === "JSXAttribute")
    .map((node) => {
      const value = node.value as Node | null;
      return { name: String((node.name as Node).name), value: value?.type === "JSXExpressionContainer" ? (value.expression as Node) : value };
    });

// What a className may come to. Each class is written out in it: Tailwind
// leaves out one it cannot read there, also one of parts.css, so one put
// together from pieces would have no look at all.
function classesOf(node: Node | null): string[] {
  const text = node && textOf(node);
  if (typeof text === "string") return text.split(/\s+/).filter(Boolean);
  switch (node?.type) {
    case "ConditionalExpression":
      return [...classesOf(node.consequent as Node), ...classesOf(node.alternate as Node)];
    case "TemplateLiteral": {
      const quasis = node.quasis as Node[];
      const glued = quasis.some((q, i) => (i > 0 && /^\S/.test(textOf(q)!)) || (i < quasis.length - 1 && /\S$/.test(textOf(q)!)));
      return [...(glued ? ["(put together from pieces)"] : []), ...quasis.flatMap(classesOf), ...(node.expressions as Node[]).flatMap(classesOf)];
    }
    default:
      return [`(not written out: ${node?.type})`];
  }
}
const classesIn = (code: string) => attributes(code).flatMap(({ name, value }) => (name === "className" ? classesOf(value) : []));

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

async function lookIn(file: string, code: string): Promise<string[]> {
  const nodes = nodesIn(code);
  // Any string may end up in className, not only one written there.
  const strings = nodes.map(textOf).filter((text) => text !== null).join(" ");
  const painted = attributes(code).filter(({ name, value }) => /^(fill|stroke|color)$/.test(name) && !["none", "currentColor"].includes(String(value && textOf(value))));
  return [
    ...[...(await utilitiesIn(strings))].filter(([name, props]) => name !== HIDDEN && props.some((p) => LOOK.test(p))).map(([name]) => name),
    ...[...strings.matchAll(new RegExp(COLOR, "gi"))].map(([color]) => color),
    ...attributes(code).filter(({ name }) => name === "style").map(() => "style="),
    ...painted.map(({ name }) => `${name}=`),
    // The app has one stylesheet, so a screen brings none of its own.
    ...nodes.filter((n) => n.type === "ImportDeclaration" && file !== "main.tsx").map((n) => textOf(n.source as Node)!).filter((from) => from.endsWith(".css")),
  ];
}

describe("the look of a screen", () => {
  it.each([
    ["a utility, also behind a width or a state", '<p className="flex min-w-0 bg-white hover:text-red-700 min-[700px]:rounded-lg dark:shadow-sm font-medium" />', ["bg-white", "hover:text-red-700", "min-[700px]:rounded-lg", "dark:shadow-sm", "font-medium"]],
    ["a value of its own", '<p className="p-[3px] text-[#123456] [color:red]" />', ["text-[#123456]", "[color:red]", "#123456"]],
    ["classes over two lines", '<p className="flex\n  bg-white" />', ["bg-white"]],
    ["classes kept in a constant", 'const box = "bg-white";', ["bg-white"]],
    ["the space between lines of text, and the color of a control", '<input className="leading-loose accent-red-500" />', ["leading-loose", "accent-red-500"]],
    ["an inline style", '<p style={{ borderRadius: 8, color: "red" }} />', ["style="]],
    ["a painted icon", '<svg fill="none" stroke="currentColor"><path fill="red" /></svg>', ["fill="]],
    ["a stylesheet of its own", 'import "./screen.css";', ["./screen.css"]],
    ["nothing in a comment or in what the Member reads", '// "bg-white"\n<p>a border "underline" #fff{/* <p style="" /> */}</p>', []],
  ])("finds %s", async (_, code, look) => {
    expect((await lookIn("pages/Screen.tsx", code)).sort()).toEqual([...look].sort());
  });

  it.each([
    ["on ? 'card' : 'list'", ["card", "list"]],
    ["`form ${on ? 'pt-4' : ''}`", ["form", "pt-4"]],
    ["`btn-${kind}`", ["(put together from pieces)", "btn-", "(not written out: Identifier)"]],
    ["'btn-' + kind", ["(not written out: BinaryExpression)"]],
    ["kind", ["(not written out: Identifier)"]],
  ])("reads the classes of className={%s}", (expression, classes) => {
    expect(classesIn(`<p className={${expression}} />`)).toEqual(classes);
  });

  it.each(screens)("is not fixed in $file", async ({ file, code }) => {
    expect(await lookIn(file, code)).toEqual([]);
  });

  it.each(screens)("comes from classes that exist, in $file", async ({ code }) => {
    const used = classesIn(code);
    const utilities = await utilitiesIn(used.join(" "));
    const parts = new Set([...PARTS.matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name));
    expect(used.filter((name) => !parts.has(name) && !utilities.has(name))).toEqual([]);
  });

  // The themes draw a select's arrow on .select.
  it.each(screens)("tells a select from an input, in $file", ({ code }) => {
    const wrong = nodesIn(code)
      .filter((node) => node.type === "JSXOpeningElement" && (node.name as Node).name === "select")
      .map((node) => (node.attributes as Node[]).find((a) => (a.name as Node | undefined)?.name === "className")?.value as Node | null)
      .filter((value) => !classesOf(value).includes("select"));
    expect(wrong).toEqual([]);
  });

  // No test here draws a page, so this holds the rule that keeps one from going sideways:
  // the name of a calendar or a Member can be one word that is longer than a phone is wide.
  it("breaks a long word beside its name, and no theme takes that back", () => {
    const breaks = (css: string) => {
      const found: string[] = [];
      postcss.parse(css).walkRules((rule) => {
        if (rule.selectors.some((s) => /\.kv dd$/.test(s))) rule.walkDecls(/^(overflow-wrap|word-wrap|word-break|white-space(-collapse)?|text-wrap(-mode)?)$/, (d) => void found.push(`${d.prop}: ${d.value}`));
      });
      return found;
    };
    const themes = readdirSync(path.join(SRC, "design/themes"), { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
    expect(themes.length).toBeGreaterThan(3);
    expect([breaks(PARTS), ...themes.map((file) => breaks(readFileSync(path.join(SRC, "design/themes", file), "utf8")))]).toEqual([["overflow-wrap: anywhere"], ...themes.map(() => [])]);
  });

  it("takes every color of a part from a token", () => {
    const [tokens, parts] = [PARTS.slice(0, PARTS.indexOf("@layer components")), PARTS.slice(PARTS.indexOf("@layer components"))];
    expect(tokens).toMatch(COLOR);
    const fixed: string[] = [];
    postcss.parse(parts).walkDecls(/^(color|background.*|border(-(top|right|bottom|left))?(-color)?|outline(-color)?|box-shadow|fill|stroke)$/, (d) => {
      const written = d.value.replaceAll(/color-mix\(in srgb, var\(--ff-[\w-]+\) \d+%, (transparent|var\(--ff-[\w-]+\))\)|var\(--ff-[\w-]+\)|\b(none|inherit|transparent|solid)\b|[\d.]+(px|rem)?/g, "");
      if (written.trim()) fixed.push(`${d.prop}: ${d.value}`);
    });
    expect(fixed).toEqual([]);
  });
});
