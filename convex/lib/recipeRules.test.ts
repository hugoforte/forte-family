// What a Recipe may say, and how one is found. All Recipes are made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { findRecipes, findsOf, isSameRecipe, MAX_FINDS, MAX_INGREDIENTS, MAX_RECIPE_NAME, MAX_SERVINGS, MAX_STEPS, MAX_TIME, parseRecipe } from "./recipeRules";
import { MAX_LINK } from "./pageLink";

const refused = (raw: unknown): unknown => {
  try {
    parseRecipe(raw);
  } catch (err) {
    return err instanceof ConvexError ? err.data : err;
  }
  return "no refusal";
};

describe("what a Recipe may say", () => {
  // A backend stops a change that computes for a second.
  it.each([" ", "\n", "\t\n"])("is refused at once where it is far too long, also when it is nothing but %j", (part) => {
    const start = performance.now();
    const long = `Boil.${part.repeat(60_000)}Serve.`;
    expect(refused({ name: "Soup", steps: long })).toBe(`The steps are at most ${MAX_STEPS} characters`);
    expect(parseRecipe({ name: "Soup", time: long }).time).toBe("Boil. Serve.");
    expect(refused({ name: "Soup", link: long })).toBe("A link begins with https:// and the name of a site");
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("needs a name and nothing else", () => {
    expect(parseRecipe({ name: "  Red   lentil soup " })).toEqual({ name: "Red lentil soup", ingredients: "", steps: "" });
    expect(parseRecipe({ name: "Soup", servings: null, ingredients: null, steps: undefined })).toEqual({ name: "Soup", ingredients: "", steps: "" });
    for (const raw of [{}, { name: " " }, { name: 7 }, { name: ["Soup"] }]) expect(refused(raw)).toBe("A Recipe needs a name");
    expect(refused([])).toBe("Expected an object");
  });

  it("keeps the text as it was typed, but for the empty lines around it and how a line ends", () => {
    const { ingredients, steps, servings } = parseRecipe({ name: "Soup", servings: " 4 to  6 ", ingredients: "\n\n  2 onions,  chopped\r\n\r\nFor the top:\r1 lime \n \n", steps: "Boil.\u2028Serve." });
    expect(ingredients).toBe("  2 onions,  chopped\n\nFor the top:\n1 lime");
    expect(steps).toBe("Boil.\nServe.");
    expect(servings).toBe("4 to 6");
    expect(parseRecipe({ name: "Cre\u0301pes", ingredients: "cre\u0301me" })).toMatchObject({ name: "Cr\u00E9pes", ingredients: "cr\u00E9me" });
    expect(parseRecipe({ name: "Soup", time: " 1 h\n 30 min ", link: " https://example.com/soup?utm_source=a " })).toEqual({ name: "Soup", time: "1 h 30 min", link: "https://example.com/soup", ingredients: "", steps: "" });
    expect(Object.keys(parseRecipe({ name: "Soup", servings: "  ", time: "\n", link: " " }))).toEqual(["name", "ingredients", "steps"]);
  });

  it("has a longest name, text and number of servings, and a refusal never repeats what was sent", () => {
    const most = { name: "n".repeat(MAX_RECIPE_NAME), servings: "s".repeat(MAX_SERVINGS), time: "h".repeat(MAX_TIME), link: `https://example.com/${"a".repeat(MAX_LINK - 20)}`, ingredients: "i".repeat(MAX_INGREDIENTS), steps: "t".repeat(MAX_STEPS) };
    expect(parseRecipe(most)).toEqual(most);
    expect(refused({ ...most, name: `${most.name}n` })).toBe("A Recipe's name is at most 120 characters");
    expect(refused({ ...most, servings: `${most.servings}s` })).toBe("How many a Recipe serves is at most 40 characters");
    expect(refused({ ...most, ingredients: `${most.ingredients}i` })).toBe("The Ingredients are at most 8000 characters");
    expect(refused({ ...most, steps: `${most.steps}t` })).toBe("The steps are at most 30000 characters");
    expect(refused({ ...most, time: `${most.time}h` })).toBe("How long a Recipe takes is at most 40 characters");
    expect(refused({ ...most, link: "http://example.com/" })).toBe("A link begins with https:// and the name of a site");
    expect(refused({ ...most, servings: 4 })).toBe("How many a Recipe serves must be text");
    expect(refused({ ...most, time: 90 })).toBe("How long a Recipe takes must be text");
    expect(refused({ ...most, ingredients: ["2 onions"] })).toBe("The Ingredients must be text");
    expect(refused({ ...most, steps: { one: "Boil" } })).toBe("The steps must be text");
  });

  it("is the same as another with the same words in each part", () => {
    const soup = { name: "Soup", servings: "4", time: "1 h", link: "https://example.com/soup", ingredients: "1 onion", steps: "Boil." };
    expect(isSameRecipe(soup, { ...soup })).toBe(true);
    for (const other of [{ name: "soup" }, { servings: undefined }, { time: "2 h" }, { link: undefined }, { ingredients: "2 onions" }, { steps: "Fry." }]) expect(isSameRecipe(soup, { ...soup, ...other })).toBe(false);
  });
});

describe("the words by which a Recipe is found", () => {
  it("are those of its Ingredients, each once, without accents and numbers", () => {
    expect(findsOf("2 onions, chopped\n200 g Crème fraîche\n1 ONION\n2 Onions\n½ 7up")).toBe("onions chopped g creme fraiche onion 7up");
    expect(findsOf("")).toBe("");
  });

  it("stop at a length, with whole words", () => {
    const finds = findsOf(Array.from({ length: 900 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}x`).join("\n"));
    expect(finds.length).toBeLessThanOrEqual(MAX_FINDS);
    expect(finds.length).toBeGreaterThan(MAX_FINDS - 12);
    expect(finds).toMatch(/word\w\d+x$/);
  });
});

describe("the search", () => {
  const recipe = (name: string, ingredients = "") => ({ name, finds: findsOf(ingredients) });
  const all = [recipe("Banana pancakes", "2 bananas\n1 egg"), recipe("Chicken with rice", "1 chicken\n1 onion\n1 cup rice"), recipe("Crème brûlée", "4 eggs\n1 cup cream"), recipe("Onion soup", "6 onions\nbread"), recipe("Eggplant bake", "1 eggplant\n1 onion"), recipe("Presto sauce", "1 tomato")];
  const find = (typed: string) => findRecipes(all, typed).map(({ recipe, inName }) => (inName ? recipe.name : `(${recipe.name})`));

  it.each([
    // All of them, in the order they have, without a word.
    ["", ["Banana pancakes", "Chicken with rice", "Crème brûlée", "Onion soup", "Eggplant bake", "Presto sauce"]],
    [" , ", ["Banana pancakes", "Chicken with rice", "Crème brûlée", "Onion soup", "Eggplant bake", "Presto sauce"]],
    // The name comes before an Ingredient. One or many is the same.
    ["onion", ["Onion soup", "(Chicken with rice)", "(Eggplant bake)"]],
    ["ONIONS", ["Onion soup", "(Chicken with rice)", "(Eggplant bake)"]],
    ["tomatoes", ["(Presto sauce)"]],
    ["egg", ["Eggplant bake", "(Banana pancakes)", "(Crème brûlée)"]],
    ["creme brulee", ["Crème brûlée"]],
    ["Crème", ["Crème brûlée"]],
    // Each word, wherever it is.
    ["rice onion", ["(Chicken with rice)"]],
    ["soup bread", ["(Onion soup)"]],
    ["rice banana", []],
    ["press", []],
    // While it is typed: the beginning of a word, and not its middle.
    ["pan", ["Banana pancakes"]],
    ["cakes", []],
    ["gas", []],
  ])("%s", (typed, names) => expect(find(typed)).toEqual(names));
});
