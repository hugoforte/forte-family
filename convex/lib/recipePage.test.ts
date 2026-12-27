// Pages in the shapes that sites of Recipes have. Every one is made up here.
import { describe, expect, it } from "vitest";
import { findRecipe, type FoundRecipe } from "./recipePage";
import { MAX_INGREDIENTS, MAX_RECIPE_NAME, MAX_STEPS, parseRecipe } from "./recipeRules";

const PIE = { "@context": "https://schema.org", "@type": "Recipe", name: "Leek pie", recipeIngredient: ["2 leeks", "1 cup milk"], recipeInstructions: "Bake it." };
const FOUND = { name: "Leek pie", ingredients: "2 leeks\n1 cup milk", steps: "Bake it." };
const script = (json: unknown) => `<script type="application/ld+json">${typeof json === "string" ? json : JSON.stringify(json).replaceAll("</", "<\\/")}</script>`;
const page = (...json: unknown[]) => `<!doctype html><html><head><title>Leek pie | Example Kitchen</title>${json.map(script).join("\n")}</head><body><p>Pie</p></body></html>`;
const find = (...json: unknown[]) => findRecipe(page(...json)).recipe;
const pie = (over: object) => find({ ...PIE, ...over }) as FoundRecipe;

describe("the Recipe of a page", () => {
  it.each<[string, unknown[]]>([
    ["alone", [PIE]],
    ["in a list", [[{ "@type": "Organization", name: "Example Kitchen" }, PIE]]],
    ["in a graph", [{ "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, { "@type": "Person", name: "Pat" }, PIE] }]],
    ["as what the page is about", [{ "@type": "WebPage", mainEntity: PIE }]],
    ["as what an article is about", [{ "@type": "Article", mainEntityOfPage: { "@type": "WebPage", mainEntity: [PIE] } }]],
    ["in a list of things", [{ "@type": "ItemList", itemListElement: [{ "@type": "ListItem", position: 1, item: PIE }] }]],
    ["with more than one type", [{ ...PIE, "@type": ["NewsArticle", "Recipe"] }]],
    ["with its type as a link", [{ ...PIE, "@type": "http://schema.org/Recipe" }]],
    ["in the second script", [{ "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", name: "Pies" }] }, PIE]],
    ["after a script that is no JSON", ["{ not json", PIE]],
    ["after a link to one that says nothing", [{ "@type": "Recipe", "@id": "#pie", name: "Another pie" }, PIE]],
    ["before another one", [PIE, { ...PIE, name: "Another pie" }]],
  ])("is found %s", (_, json) => expect(find(...json)).toEqual(FOUND));

  it("is found in other spellings of the script, and with line ends in its text", () => {
    const json = JSON.stringify(PIE);
    for (const html of [`<SCRIPT class="a" TYPE='application/ld+json' id=b>\n${json}\n</SCRIPT >`, `<script type=application/ld+json>${json}</script>`, `<script type="application/ld&#x2B;json">${json}</script>`]) expect(findRecipe(html).recipe).toEqual(FOUND);
    expect(find(json.replace("Bake it.", 'Take a 9\\" tin.\r\n\tBake it.'))).toEqual({ ...FOUND, steps: 'Take a 9" tin.\nBake it.' });
  });

  it("is not looked for in another script, in a script's text, or where there is none", () => {
    for (const html of ["", "<title>Pie</title>", `<script>${JSON.stringify(PIE)}</script>`, `<script>${script(PIE)}</script>`, `<script type="application/ld+json">${JSON.stringify(PIE)}`]) expect(findRecipe(html).recipe).toBeNull();
    for (const json of [null, 7, "7", [], {}, { "@type": "Product", name: "Pie" }, { "@type": "RecipeBook", ...{ recipeIngredient: ["1 leek"] } }, { "@type": "Recipe" }, { "@type": "Recipe", name: "Pie", recipeIngredient: [], recipeInstructions: "" }, { "@type": "Recipe", name: "Pie", recipeIngredient: [null, 7.5, {}].slice(0, 1) }]) expect(find(json)).toBeNull();
  });

  // Only what the app keeps goes on from here.
  it("comes without all else that the page says", () => {
    const found = pie({ image: "https://example.com/pie.jpg", description: "The best", review: [{ reviewBody: "Good" }], aggregateRating: { ratingValue: 5 }, nutrition: { calories: "200" }, suitableForDiet: "https://schema.org/GlutenFreeDiet", keywords: "nut-free", author: { name: "Pat" }, totalTime: "PT1H", recipeYield: 4 });
    expect(found).toEqual({ ...FOUND, servings: "4", time: "1 h" });
  });

  it("has the title of the page for a name when it has none, and the page has one without a Recipe", () => {
    expect(find({ ...PIE, name: undefined })?.name).toBe("Leek pie | Example Kitchen");
    const title = (html: string) => findRecipe(html).title;
    expect(title('<title>Pie | Example</title><meta name="a" content="b"><meta content="Pat&#39;s &amp; Sam&#8217;s pie" property="og:title">')).toBe("Pat's & Sam’s pie");
    expect(title("<meta property='og:title' content='A \"big\" pie'><title>Pie</title>")).toBe('A "big" pie');
    expect(title('<meta property="og:title" content=""><TITLE lang="en">\n Pie\n &lt;b&gt;today&lt;/b&gt; </TITLE>')).toBe("Pie today");
    expect(title("<p>Pie</p>")).toBe("");
    const long = `${"a".repeat(MAX_RECIPE_NAME - 1)}😀`;
    for (const html of [`<title>${long}</title>`, `<meta property="og:title" content="${long}">`]) expect(title(html)).toBe("a".repeat(MAX_RECIPE_NAME - 1));
  });
});

describe("its Ingredients", () => {
  it("are one a line, whichever way they are written", () => {
    expect(pie({ recipeIngredient: ["  2   leeks ", "", null, "1 cup\nmilk", { "@type": "PropertyValue", name: "Salt" }, "<b>3</b> eggs"] }).ingredients).toBe("2 leeks\n1 cup milk\nSalt\n3 eggs");
    expect(pie({ recipeIngredient: "2 leeks\n1 cup milk<br>3 eggs" }).ingredients).toBe("2 leeks\n1 cup milk\n3 eggs");
    expect(pie({ recipeIngredient: [], ingredients: ["2 leeks"] }).ingredients).toBe("2 leeks");
  });

  it("keep their fractions", () => {
    expect(pie({ recipeIngredient: ["1&frac12; cups flour", "&#189; tsp salt", "1&#x2044;2 lb leeks", "1 ½ cups milk", "3⁄4 cup oil"] }).ingredients).toBe("1½ cups flour\n½ tsp salt\n1/2 lb leeks\n1 ½ cups milk\n3/4 cup oil");
  });
});

describe("its steps", () => {
  const steps = (recipeInstructions: unknown) => pie({ recipeInstructions }).steps;
  const step = (text: string) => ({ "@type": "HowToStep", text });
  it.each<[string, unknown, string]>([
    ["one text", "Mix.\n\n  Bake.\rRest.\r\nServe.  ", "Mix.\nBake.\nRest.\nServe."],
    ["one text with tags", "<ol><li>Mix.</li><li>Bake <b>it</b>.</li></ol><p>Serve.</p>", "Mix.\nBake it.\nServe."],
    ["texts", ["Mix.", "Bake."], "Mix.\nBake."],
    ["steps", [step("Mix."), { "@type": "HowToStep", name: "Bake." }, { "@type": "HowToStep", text: "", name: "Rest." }, { "@type": "HowToStep", name: "Serve", text: "Serve it warm." }], "Mix.\nBake.\nRest.\nServe it warm."],
    ["a list of steps", { "@type": "ItemList", itemListElement: [step("Mix."), { "@type": "ListItem", item: step("Bake.") }] }, "Mix.\nBake."],
    ["steps with directions", [{ "@type": "HowToStep", name: "Dough", itemListElement: [{ "@type": "HowToDirection", text: "Mix." }, { "@type": "HowToTip", text: "Rest it." }] }], "Mix.\nRest it."],
    ["parts", [{ "@type": "HowToSection", name: "For the dough:", itemListElement: [step("Mix.")] }, { "@type": "HowToSection", name: "To bake", itemListElement: [step("Bake."), step("Serve.")] }], "For the dough:\nMix.\n\nTo bake:\nBake.\nServe."],
    ["parts without a name", [{ "@type": "HowToSection", itemListElement: step("Mix.") }], "Mix."],
    ["nothing that says a step", [7, null, true, {}, { "@type": "HowToStep" }], "7"],
  ])("are read from %s", (_, raw, expected) => expect(steps(raw)).toBe(expected));
});

describe("how long it takes, and for how many", () => {
  it.each([["PT1H30M", "1 h 30 min"], ["PT90M", "1 h 30 min"], ["pt45m", "45 min"], ["P0DT0H20M0S", "20 min"], ["P0Y0M0DT2H0M0.000S", "2 h"], ["PT1.5H", "1 h 30 min"], ["P1DT2H", "1 day 2 h"], ["P2D", "2 days"]])("%s is %s", (totalTime, time) => expect(pie({ totalTime }).time).toBe(time));
  it.each(["", "PT0M", "PT", "P", "30 minutes", "PT1H30M and more", "T1H", 90, null, ["a", "b"], {}])("%j says no time", (totalTime) => expect(pie({ totalTime })).not.toHaveProperty("time"));
  it("is that to prepare and to cook, when nothing says it for all", () => {
    expect(pie({ totalTime: "PT0M", prepTime: "PT20M", cookTime: "PT50M" }).time).toBe("1 h 10 min");
    expect(pie({ totalTime: "PT1H", prepTime: "PT20M", cookTime: "PT50M" }).time).toBe("1 h");
    expect(pie({ cookTime: "PT50M" }).time).toBe("50 min");
  });

  it.each([[4, "4"], ["4 servings", "4 servings"], [["12", "12 muffins"], "12 muffins"], [["12 muffins", "12"], "12 muffins"], [{ "@type": "QuantitativeValue", value: 6, unitText: "people" }, "6 people"], [["4", `4 ${"very ".repeat(20)}hungry people`], "4"]])("%j serves %s", (recipeYield, servings) => expect(pie({ recipeYield }).servings).toBe(servings));
  it.each(["", null, [], {}, true, "very ".repeat(20)])("%j says no number", (recipeYield) => expect(pie({ recipeYield })).not.toHaveProperty("servings"));
  it("also has an old name", () => expect(pie({ yield: "4" }).servings).toBe("4"));
});

describe("the text of a page", () => {
  const text = (raw: string) => pie({ recipeInstructions: raw }).steps;

  it("has no tag in it, however it is written", () => {
    expect(text('Mix <a href="https://example.com/">it</a> <img src=x onerror="alert(1)">well<!-- <b>not</b> > hidden -->.')).toBe("Mix it well.");
    expect(text("Mix.<script>alert(1)</script ><STYLE media=a>p{}</style> Bake.<style>q{}")).toBe("Mix. Bake.");
    expect(text("&lt;b&gt;Mix&lt;/b&gt; &amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt; it.")).toBe("Mix it.");
    for (const raw of ["<<b>script>alert(1)</<b>script>", "<scr<b></b>ipt src=x>", "<img src=x onerror=alert(1)", "<sc\u200Bript>a</sc\u200Bript>", "&amp;amp;lt;b&amp;amp;gt;", "&#60;b&#62;&#x26;#60;b&#x26;#62;"]) expect(text(`Mix. ${raw}`)).not.toMatch(/<[a-z/!?]/i);
    expect(text("Mix < 5 min, at 3 > 2.")).toBe("Mix < 5 min, at 3 > 2.");
  });

  it("has the signs that the page means", () => {
    expect(text("Cr&egrave;me br&ucirc;l&eacute;e &amp; jalape&ntilde;o&nbsp;&ndash; 180&deg;C &quot;hot&quot; &AElig;&#8217;s&#x1F967; &Ouml;l &szlig;")).toBe("Crème brûlée & jalapeño – 180°C \"hot\" Æ’s🥧 Öl ß");
    // No sign of any page.
    expect(text("a &nosuch; &constructor; &toString; b & c &#x110000;&#0;&#xD800; d")).toBe("a &nosuch; &constructor; &toString; b & c d");
  });

  it("has no sign in it that nobody can see", () => {
    expect(text("M\u200Bi\u202Ex\uFEFF \u{E0041}\u{E0042}i\u00ADt\u2066.\u0007\uE000\uFFF9\uFFFF\u3164&#8203;&#x202E;")).toBe("Mix it.");
    expect(pie({ name: "Leek\u202E pie", recipeIngredient: ["2 le\u200Beks"] })).toMatchObject({ name: "Leek pie", ingredients: "2 leeks" });
  });

  it("is cut in a name, and refused by Save where the end would get lost unseen", () => {
    const long = pie({ name: "a".repeat(500), recipeIngredient: ["b".repeat(MAX_INGREDIENTS + 50)], recipeInstructions: "c".repeat(MAX_STEPS + 50) });
    expect([long.name.length, long.ingredients.length, long.steps.length]).toEqual([MAX_RECIPE_NAME, MAX_INGREDIENTS + 1, MAX_STEPS + 1]);
    expect(() => parseRecipe(long)).toThrow(`The Ingredients are at most ${MAX_INGREDIENTS} characters`);
    expect(() => parseRecipe({ ...long, ingredients: "" })).toThrow(`The steps are at most ${MAX_STEPS} characters`);
  });
});

describe("a page that harms", () => {
  const LONG = 2 * 1024 * 1024;
  const many = (text: string) => text.repeat(Math.floor(LONG / text.length));

  it("is nested a thousand deep, or a million", () => {
    const nested = (depth: number, inside: string) => `${"[".repeat(depth)}${inside}${"]".repeat(depth)}`;
    expect(find(nested(5, JSON.stringify(PIE)))).toEqual(FOUND);
    for (const depth of [1_000, 900_000]) {
      expect(find(nested(depth, JSON.stringify(PIE)))).toBeNull();
      expect(find(`{"@graph":`.repeat(1_000) + "7" + "}".repeat(1_000))).toBeNull();
      expect(find(JSON.stringify(PIE).replace('"Bake it."', nested(depth, '"Bake it."')))).toEqual({ ...FOUND, steps: "" });
    }
  });

  it("has names in it that mean something to the code", () => {
    expect(find('{"__proto__":{"@type":"Recipe","recipeIngredient":["1 leek"]},"constructor":7}')).toBeNull();
    expect(find(JSON.stringify(PIE).replace("{", '{"__proto__":{"steps":"no"},"toString":7,"hasOwnProperty":8,'))).toEqual(FOUND);
    expect(({} as Record<string, unknown>).steps).toBeUndefined();
  });

  it("has very many things, of which only so many are looked at", () => {
    const things = Array.from({ length: 30_000 }, () => ({ "@type": "Thing" }));
    expect(find([PIE, ...things])).toEqual(FOUND);
    expect(find([...things, PIE])).toBeNull();
  });

  // Read again and again, one of them is over in no time, and all of a page take seconds.
  it("has nothing but spaces where each script says what it is", () => {
    const html = many(`<script type=${" ".repeat(990)}></script>`);
    const began = performance.now();
    expect(findRecipe(html).recipe).toBeNull();
    expect(performance.now() - began).toBeLessThan(1_000);
  });

  // Each of these takes minutes when one part of the page is read again and again.
  it.each<[string, () => string]>([
    ["scripts that begin", () => many("<script ")],
    ["scripts that never end", () => many("<script>")],
    ["spaces in one script", () => `<script type=${many(" ")}></script>`],
    ["scripts of JSON",() => many('<script type="application/ld+json">{"@type":"Recipe"}</script>')],
    ["quotes in JSON that never end", () => script(`{"a":"${many('\\"')}`)],
    ["titles", () => many("<title ") + many("<title>")],
    ["metas", () => `<meta property="og:title" ${many("content= ")}>${many("<meta ")}`],
    ["comments in a text", () => page({ ...PIE, recipeInstructions: many("<!-- ") })],
    ["tags in a text", () => page({ ...PIE, recipeInstructions: many("<style ") + many("<style>") })],
    ["signs in a text", () => page({ ...PIE, recipeInstructions: many("&amp;amp;") })],
    ["spaces in a text", () => page({ ...PIE, name: many(" ") + ":", recipeInstructions: [{ "@type": "HowToSection", name: many(" :"), itemListElement: [many(" ")] }] })],
    ["letters of a time", () => page({ ...PIE, totalTime: many("P0"), recipeYield: many("7 ") })],
  ])("is long, and holds nothing but %s", (_, html) => {
    const began = performance.now();
    findRecipe(html());
    expect(performance.now() - began).toBeLessThan(5_000);
  });
});
