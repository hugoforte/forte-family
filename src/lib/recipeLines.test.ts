// What the text of a Recipe says, line by line (recipeLines.ts). All lines are made up.
import { describe, expect, it } from "vitest";
import { DEMO_RECIPES } from "../../convex/seedData";
import { MAX_INGREDIENTS } from "../../convex/lib/recipeRules";
import { MAX_ITEM_AMOUNT, MAX_ITEM_NAME, parseItem } from "../../convex/lib/shoppingRules";
import { partsOf, thingsOf, thingsToBuy, toBuy } from "./recipeLines";

describe("the lines of a Recipe", () => {
  it("are read without what stands before them, and go under the heading above them", () => {
    expect(partsOf("- 2 onions\n\n• 1 lime\nFor the sauce:\n[x] 1 cup milk\n---\n☐ 2 eggs\nTo serve :\n")).toEqual([
      { heading: null, lines: [{ number: 1, text: "2 onions" }, { number: 3, text: "1 lime" }] },
      { heading: "For the sauce", lines: [{ number: 5, text: "1 cup milk" }, { number: 7, text: "2 eggs" }] },
      { heading: "To serve", lines: [] },
    ]);
    expect(partsOf("1. Mash them.\n2. Fry them.").flatMap(({ lines }) => lines.map(({ text }) => text))).toEqual(["Mash them.", "Fry them."]);
    expect(partsOf("")).toEqual([]);
  });

  it("keep their numbers and bullets where one speaks of another", () => {
    expect(partsOf("For the top:\n1. Mash them.\n\n- Do step 1 again.", true)).toEqual([{ heading: "For the top", lines: [{ number: 2, text: "1. Mash them." }, { number: 4, text: "- Do step 1 again." }] }]);
  });

  it("are all there, however long, and a long one is no heading", () => {
    const long = `Stir ${"and stir ".repeat(100)}:`;
    expect(partsOf(long)).toEqual([{ heading: null, lines: [{ number: 1, text: long }] }]);
  });
});

describe("an Ingredient as an Item", () => {
  const read = (line: string) => {
    const { name, amount, work } = toBuy(line);
    return [name, amount, work];
  };

  it.each([
    // What is done to it stays in the kitchen.
    ["2 onions, chopped", "onions", "2", ", chopped"],
    ["1 onion, peeled and finely diced", "onion", "1", ", peeled and finely diced"],
    ["1 onion, cut into 8 wedges", "onion", "1", ", cut into 8 wedges"],
    ["2 carrots (peeled)", "carrots", "2", "(peeled)"],
    ["200 g butter, at room temperature", "butter", "200 g", ", at room temperature"],
    ["1 cup sugar, divided, plus more for the top", "sugar", "1 cup", ", divided, plus more for the top"],
    ["Yogurt, to serve", "Yogurt", undefined, ", to serve"],
    ["Salt and pepper to taste", "Salt and pepper", undefined, "to taste"],
    ["Oil for frying", "Oil", undefined, "for frying"],
    ["Parsley (optional)", "Parsley", undefined, "(optional)"],
    ["1 cup finely chopped onion", "onion", "1 cup", "finely chopped"],
    ["1 chopped onion, divided", "onion", "1", "chopped, divided"],
    ["1/2 tsp freshly grated nutmeg", "freshly grated nutmeg", "1/2 tsp", ""],
    // What makes it another thing to buy stays.
    ["400 g tomatoes, canned", "tomatoes, canned", "400 g", ""],
    ["1 lb tomatoes, canned, drained", "tomatoes, canned", "1 lb", ", drained"],
    ["4 boneless, skinless chicken thighs", "boneless, skinless chicken thighs", "4", ""],
    ["2 cans chopped tomatoes", "chopped tomatoes", "2 cans", ""],
    ["1 lb minced meat", "minced meat", "1 lb", ""],
    ["fresh basil", "fresh basil", undefined, ""],
    // The measures of a kitchen.
    ["2 tbsp olive oil", "olive oil", "2 tbsp", ""],
    ["2 Tbsp. gochujang", "gochujang", "2 Tbsp.", ""],
    ["1 tablespoon of honey", "honey", "1 tablespoon", ""],
    ["1 1/2 cups flour", "flour", "1 1/2 cups", ""],
    ["1 cup quinoa", "quinoa", "1 cup", ""],
    ["1 cup (240 ml) milk", "milk", "1 cup (240 ml)", ""],
    ["1 can (14 oz) tomatoes", "tomatoes", "1 can (14 oz)", ""],
    ["1 (14 oz) can tomatoes", "tomatoes", "1 (14 oz) can", ""],
    ["1 14-oz can tomatoes", "tomatoes", "1 14-oz can", ""],
    ["2 x 400 g tins chickpeas", "chickpeas", "2 x 400 g tins", ""],
    ["3 cloves garlic, minced", "garlic", "3 cloves", ", minced"],
    ["3 garlic cloves", "garlic", "3 cloves", ""],
    ["3 large cloves garlic", "garlic", "3 large cloves", ""],
    ["2 lemongrass stalks", "lemongrass stalks", "2", ""],
    ["1 pinch salt", "salt", "1 pinch", ""],
    ["a pinch of salt", "salt", "a pinch", ""],
    ["Pinch of salt", "salt", "Pinch", ""],
    ["a good handful of spinach", "spinach", "a good handful", ""],
    // How many, and of which size.
    ["2 large eggs", "eggs", "2 large", ""],
    ["2 ripe bananas", "bananas", "2 ripe", ""],
    ["1 to 2 lemons", "lemons", "1 to 2", ""],
    ["2-3 shallots", "shallots", "2-3", ""],
    ["8 tortillas", "tortillas", "8", ""],
    ["12 lasagna sheets", "lasagna sheets", "12", ""],
    ["½ a cucumber", "cucumber", "½", ""],
    ["An onion", "onion", "1", ""],
    ["half a lemon", "lemon", "half", ""],
    ["two onions", "onions", "two", ""],
    ["2 chicken breasts (about 400 g)", "chicken breasts", "2 (about 400 g)", ""],
    ["Chicken (about 1 kg)", "Chicken", "about 1 kg", ""],
    ["1 lb 80/20 ground beef", "80/20 ground beef", "1 lb", ""],
    ["1 cup 2% milk", "2% milk", "1 cup", ""],
    // Short for a measure, as a card has it.
    ["1 t salt", "salt", "1 t", ""],
    ["2 T. butter", "butter", "2 T.", ""],
    ["1 c. flour", "flour", "1 c.", ""],
    // Two units of one amount.
    ["1 lb 4 oz ground beef", "ground beef", "1 lb 4 oz", ""],
    ["2 pounds 8 ounces potatoes, peeled", "potatoes", "2 pounds 8 ounces", ", peeled"],
    ["1 kg 200 g flour", "flour", "1 kg 200 g", ""],
    ["200 grams flour", "flour", "200 grams", ""],
    ["1 envelope yeast", "yeast", "1 envelope", ""],
    // Another thing in the shop, whatever a cook could do at home.
    ["1 tsp crushed red pepper", "crushed red pepper", "1 tsp", ""],
    ["1 cup crushed tomatoes", "crushed tomatoes", "1 cup", ""],
    ["500 g minced beef", "minced beef", "500 g", ""],
    ["4 oz sliced turkey", "sliced turkey", "4 oz", ""],
    ["2 cloves crushed garlic", "crushed garlic", "2 cloves", ""],
    // As in a pasted list.
    ["Flour 500 g", "Flour", "500 g", ""],
    ["Butter: 200 g, softened", "Butter", "200 g", ", softened"],
  ])("%s", (line, name, amount, work) => expect(read(line)).toEqual([name, amount, work]));

  it.each(["Juice of 1 lemon", "7 Up", "Salt", "Chopped walnuts or pecans, whatever is there", "5-spice powder", "whole cloves", "A little love", ", chopped", "(optional)", "2 cups", "for frying", "2, chopped", "Rice for serving six people", "Chicken thighs (boneless)"])("%s stays as it stands", (line) => expect(toBuy(line).name).toBe(line));

  // Half of the amount beside the rest of the line would be a wrong amount.
  it.each([
    "2 eggs + 1 yolk",
    "2 cups plus 1 tablespoon flour",
    "1 tbsp + 1 tsp oil",
    "3 tbsp butter, plus 1 tbsp",
    "1 onion or 2 shallots",
    "1 onion and 2 carrots",
    "1 cup milk, 2 eggs",
    "5 onions, 3 chopped and 2 sliced",
    "1 egg (or 2 small)",
    "250 g/9 oz flour",
    "1/2 cup/120 ml milk",
    "1 can 14 oz tomatoes",
  ])("%s has two amounts, and stays as it stands", (line) => expect(read(line)).toEqual([line, undefined, ""]));

  it("fits into an Item, however long the line is", () => {
    const { name, amount } = toBuy(`${"about ".repeat(5)}${"very long names of things ".repeat(20)}`);
    expect(name.length).toBeLessThanOrEqual(MAX_ITEM_NAME);
    expect(name).toMatch(/(names|of|things|very|long)…$/);
    expect(amount).toBeUndefined();
    const { amount: long } = toBuy(`1 cup (${"a lot ".repeat(40)}) milk`);
    expect(long!.length).toBeLessThanOrEqual(MAX_ITEM_AMOUNT);
    const [onions] = thingsToBuy(Array.from({ length: 100 }, (_, i) => `1 can (${i + 1} oz) onions`).join("\n"), []);
    expect(onions.amount).toMatch(/^1 can \(1 oz\) \+ 1 can \(2 oz\) \+ .*…$/);
    expect(onions.amount!.length).toBeLessThanOrEqual(MAX_ITEM_AMOUNT);
    // And says that this is not all of it.
    expect(onions.isCut).toBe(true);
    expect(thingsToBuy("1 can (1 oz) onions\n1 can (2 oz) onions", [])[0].isCut).toBeUndefined();
  });
});

// The page reads all of it anew at each change of the Shopping List.
describe("the longest text", () => {
  it.each(["chopped, ", "(", "1 cup (", "finely ", "2 large ", "a and b, ", "1\n"])("of nothing but “%s” is read at once", (part) => {
    const text = part.repeat(Math.ceil(MAX_INGREDIENTS / part.length)).slice(0, MAX_INGREDIENTS);
    const start = performance.now();
    thingsToBuy(text, []);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  // Longer than a Family's own Recipes together: 40 Meals with 60 lines each, no two alike.
  it("of two weeks is read at once", () => {
    const sources = Array.from({ length: 40 }, (_, meal) => ({ times: 1.5, ingredients: Array.from({ length: 60 }, (_, line) => `1 1/2 cups thing ${"abcdefgh"[line % 8]}${line}x${meal}, finely chopped`).join("\n") }));
    const onList = Array.from({ length: 200 }, (_, i) => `other thing ${i}`);
    const start = performance.now();
    expect(thingsOf(sources, onList)).toHaveLength(2_400);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe("what a Recipe needs", () => {
  const all = (ingredients: string, onList: string[] = []) => thingsToBuy(ingredients, onList).map(({ name, amount }) => (amount === undefined ? name : `${name}: ${amount}`));

  it("names each thing once, with all that its lines need together", () => {
    expect(all("2 onions\nFor the sauce:\n1 onion, chopped\n1 cup milk\nSalt\n1 tsp salt\nMilk\n1 can tomatoes\n200 g tomatoes")).toEqual(["onions: 3", "milk: 1 cup + some", "Salt: 1 tsp + some", "tomatoes: 1 can + 200 g"]);
    expect(all("Salt\nSalt, to taste\nsalt")).toEqual(["Salt"]);
  });

  it("calls a thing by the word for many of it, once a line does", () => {
    expect(all("1 onion\n2 onions\n1 cherry\n10 cherries")).toEqual(["onions: 3", "cherries: 11"]);
    expect(all("1 onion\n2 onions", ["Onion"])).toEqual(["Onion: 3"]);
  });

  it("says how many times a line is needed whose numbers it does not understand", () => {
    expect(all("2 eggs + 1 yolk\n2 eggs + 1 yolk\nJuice of 1 lemon")).toEqual(["2 eggs + 1 yolk: × 2", "Juice of 1 lemon"]);
    expect(all("5-spice powder\n5-spice powder\nParsley\nParsley")).toEqual(["5-spice powder", "Parsley"]);
  });

  // Listed once and without a word, the Family would buy half of it.
  it.each([
    "1-1/2 cups flour",
    "1/2-3/4 cup water",
    "1½-2 cups water",
    "1⁄2 cup sugar",
    "⅛ tsp cayenne",
    "1⅛ tsp salt",
    ".5 lb butter",
    "an 8-ounce steak",
    "seven onions",
    "twelve eggs",
    "a dozen eggs",
    "a couple of onions",
    "several onions",
    "can tomatoes",
    "a handful spinach",
    "heaping cup sugar",
  ])("says how many times “%s” is needed, which it does not read", (line) => {
    expect(all(line)).toEqual([line]);
    expect(all(`${line}\n${line}`)).toEqual([`${line}: × 2`]);
    expect(thingsOf([{ ingredients: line, times: 1.5 }], []).map(({ amount }) => amount)).toEqual(["× 1 1/2"]);
  });

  it("says no such thing of a name that has a number in it", () => {
    for (const line of ["5-spice powder", "2% milk", "Canned tomatoes", "Cupcakes", "Half & half", "Salt & pepper"]) expect(all(`${line}\n${line}`)).toEqual([line]);
  });

  it("is pepper as well as peppers", () => {
    expect(all("2 peppers, sliced\nPepper", ["Peppers"])).toEqual(["Peppers: 2", "Pepper"]);
    expect(all("1 tsp pepper", ["Peppers"])).toEqual(["pepper: 1 tsp"]);
  });

  it("says what is taken away from each line of one thing", () => {
    const work = (ingredients: string) => thingsToBuy(ingredients, []).map((one) => one.work);
    expect(work("2 onions, chopped\n1 onion, cut into rings\n3 onions, chopped")).toEqual([", chopped; cut into rings"]);
    expect(work("2 onions\n1 onion, chopped")).toEqual(["chopped"]);
  });

  it("goes by the name on the Shopping List, whether that is one or many", () => {
    expect(all("1 onion\n2 tomatoes\n3 cherries", ["Onions", "Tomato", "CHERRY", "Tomato soup"])).toEqual(["Onions: 1", "Tomato: 2", "CHERRY: 3"]);
  });

  it("goes by the first of two names on the Shopping List that are the same thing", () => {
    expect(all("2 onions", ["onion", "Onions"])).toEqual(["onion: 2"]);
    expect(all("2 onions", ["Onions", "onion"])).toEqual(["Onions: 2"]);
  });

  // As the page of a stranger can have it. Each thing compared with each other takes seconds,
  // and that again with each change of the Shopping List.
  it("is quickly read when it is as many things as a Recipe has room for", () => {
    const things = Array.from({ length: MAX_INGREDIENTS / 2 }, (_, i) => String.fromCodePoint(0x4e00 + i));
    const onList = Array.from({ length: 200 }, (_, i) => `thing ${i}`);
    const began = performance.now();
    expect(all(things.join("\n"), onList)).toEqual(things);
    expect(performance.now() - began).toBeLessThan(1_000);
  });

  it("is worked out for several Recipes together, each for as many as eat", () => {
    const soup = "2 onions\n1 cup lentils\nSalt\nJuice of 1 lemon";
    const things = thingsOf([{ ingredients: soup, times: 1 }, { ingredients: "1 onion, sliced\n500 g pasta\nSalt", times: 1.5 }, { ingredients: soup, times: 1.5 }], []);
    expect(things.map(({ name, amount }) => [name, amount])).toEqual([
      ["onions", "7"],
      ["lentils", "2 1/2 cups"],
      ["Salt", undefined],
      ["Juice of 1 lemon", "× 2 1/2"],
      ["pasta", "750 g"],
    ]);
    // Which Recipe wants what, as it is written there.
    expect(things[0].wants).toEqual([{ source: 0, times: 1, amount: "2" }, { source: 1, times: 1.5, amount: "1" }, { source: 2, times: 1.5, amount: "2" }]);
    expect(things[2].wants).toEqual([{ source: 0, times: 1 }, { source: 1, times: 1.5 }, { source: 2, times: 1.5 }]);
    expect(things.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5]);
    expect(thingsOf([], [])).toEqual([]);
  });

  it("is something that the Shopping List takes, for each made-up Recipe", () => {
    for (const { ingredients } of DEMO_RECIPES) for (const { name, amount } of thingsToBuy(ingredients, [])) expect(parseItem({ name, amount })).toEqual({ name, ...(amount && { amount }) });
    expect(all(DEMO_RECIPES[0].ingredients)).toEqual(["red lentils: 2 cups", "onion: 1", "carrots: 2", "tomatoes: 1 can (14 oz)", "cumin: 1 tsp", "lime: 1", "Yogurt"]);
  });
});
