// How much of one thing several lines need together (amounts.ts). All lines are made up.
import { describe, expect, it } from "vitest";
import { isEnough, sumOf, type Needed } from "./amounts";

const sum = (...amounts: (string | undefined)[]) => sumOf(amounts.map((amount) => ({ amount, times: 1 })));
const times = (amount: string | undefined, factor: number) => sumOf([{ amount, times: factor }]);

describe("one amount", () => {
  it.each(["2", "1/2 cup", "1,5 l", "2 Tbsp.", "1 cup (240 ml)", "1 can (14 oz)", "2 x 400 g tins", "a good handful", "half", "Pinch", "about 1 kg", "1 lb 4 oz", "0.333 kg"])("%s stays as somebody typed it", (amount) => expect(sum(amount)).toBe(amount));

  it("is none where the line has none", () => {
    expect(sum(undefined)).toBeUndefined();
    expect(times(undefined, 2)).toBeUndefined();
    expect(sum()).toBeUndefined();
  });
});

describe("amounts of the same kind are added up", () => {
  it.each([
    // Plain numbers.
    [["2", "1"], "3"],
    [["½", "½"], "1"],
    [["1 1/2", "1"], "3"],
    [["two", "a", "half"], "4"],
    [["2-3", "2-3"], "4-6"],
    [["2-3", "2"], "4-5"],
    [["1 to 2", "2 or 3"], "3-5"],
    [["2 large", "3 large"], "5 large"],
    [["1 dozen", "3"], "15"],
    // g and kg, ml and l.
    [["500 g", "1 kg"], "1.5 kg"],
    [["500g", "250 grams"], "750 g"],
    [["500 g", "500 g"], "1 kg"],
    [["1 kilo", "1 Kg"], "2 kg"],
    [["1 kg", "1234 g"], "2.24 kg"],
    [["1,5 l", "250 ml"], "1.75 l"],
    [["2 dl", "5 cl"], "250 ml"],
    [["200-300 g", "200 g"], "400-500 g"],
    [["500-600 g", "500-600 g"], "1-1.2 kg"],
    [["1 to 2 lb", "1 to 2 lb"], "2-4 lb"],
    [["1/2 to 3/4 cup", "1 cup"], "1 1/2 to 1 3/4 cups"],
    [["1 liter", "1 litre"], "2 l"],
    // Of a range, the less is never said as more than the most.
    [["100.25-101 g", "100.25-101 g"], "202 g"],
    // Half a gram counts in kg too.
    [["0.00225-0.75 kg", "0.00225-0.75 kg"], "0.0045-1.5 kg"],
    // tsp, tbsp and cup.
    [["1/2 cup", "4 tbsp"], "3/4 cup"],
    [["1/2 cup", "1/2 cup"], "1 cup"],
    [["3/4 cup", "3/4 cup"], "1 1/2 cups"],
    [["1/3 cup", "1/3 cup"], "2/3 cup"],
    [["1/3 cup", "1/3 cup", "1/3 cup"], "1 cup"],
    [["1/2 cup", "1/4 cup", "1/3 cup"], "1 1/4 cups"],
    [["1 tbsp", "1 tsp"], "4 tsp"],
    [["1 tbsp", "1 1/2 tsp"], "1 1/2 tbsp"],
    [["1 T", "1 t"], "4 tsp"],
    [["2 Tbsp.", "1 tablespoon"], "3 tbsp"],
    [["1 tsp", "1 tsp", "1 tsp"], "3 tsp"],
    [["1/2-1 cup", "1/2 cup"], "1 to 1 1/2 cups"],
    [["1/4-1/2 cup", "1/4 cup"], "1/2 to 3/4 cup"],
    [["1 cup (240 ml)", "1 cup (240 ml)"], "2 cups"],
    // oz and lb.
    [["1 lb", "8 oz"], "1 1/2 lb"],
    [["1 lb 4 oz", "12 oz"], "2 lb"],
    [["1 lb 4 oz", "1 lb"], "2 1/4 lb"],
    [["8 oz", "12 ounces"], "20 oz"],
    [["1 kg 200 g", "300 g"], "1.5 kg"],
    // Packs and the like, each with its own.
    [["1 can", "2 cans"], "3 cans"],
    [["1/2 bunch", "1/2 bunch"], "1 bunch"],
    [["3 cloves", "1 clove"], "4 cloves"],
    [["a pinch", "Pinch", "1 pinch"], "3 pinches"],
    [["1 small handful", "a small handful"], "2 small handfuls"],
    [["1 can (14 oz)", "1 (14 oz) can", "1 14-oz can"], "3 cans (14 oz each)"],
    [["2 x 400 g tins", "1 x 400 g tin"], "3 tins (400 g each)"],
    [["2 x 400 g", "200 g"], "1 kg"],
    [["200 g can", "200 g can"], "2 cans (200 g each)"],
    // One bag of a pound and a half, and not one of half a pound.
    [["1 1/2 lb bag", "1 1/2 lb bag"], "2 bags (1 1/2 lb each)"],
    [["1½-oz packet", "1½-oz packet"], "2 packets (1½ oz each)"],
    [["2 x 1/2 lb bags", "1 x 1/2 lb bag"], "3 bags (1/2 lb each)"],
    [["1/2 pint", "1/4 pint"], "3/4 pint"],
    [["2 pt", "1 pint"], "3 pints"],
  ])("%j is %s", (amounts, all) => expect(sum(...amounts)).toBe(all));
});

describe("what cannot be added up", () => {
  it.each([
    [["200 g", "1 can"], "200 g + 1 can"],
    // Never cups to grams, nor ounces to grams.
    [["1 cup", "100 g"], "1 cup + 100 g"],
    [["1 lb", "500 g"], "1 lb + 500 g"],
    [["1 cup", "200 ml"], "1 cup + 200 ml"],
    [["200 g", "1 can", "300 g", "1 can"], "500 g + 2 cans"],
    [["2 large", "3"], "2 large + 3"],
    [["1 can (14 oz)", "1 can"], "1 can (14 oz) + 1 can"],
    [["2 cloves", "1 head"], "2 cloves + 1 head"],
    [["1 heaped tbsp", "1 tbsp"], "1 heaped tbsp + 1 tbsp"],
    [["1 cup (packed down well)", "1 cup"], "1 cup (packed down well) + 1 cup"],
    // Of one pack or of all of them: nobody can tell.
    [["2 cans (800 g)", "1 can (800 g)"], "2 cans (800 g) + 1 can (800 g)"],
    [["2 (about 400 g)", "1"], "2 (about 400 g) + 1"],
    [["about 1 kg", "500 g"], "about 1 kg + 500 g"],
    [["a few sprigs", "2 sprigs"], "a few sprigs + 2 sprigs"],
    // A thousand and a half, or one and a half.
    [["1,500 g", "500 g"], "1,500 g + 500 g"],
    [["1.500 g", "500 g"], "1.500 g + 500 g"],
    [["1-inch piece", "2 pieces"], "1-inch piece + 2 pieces"],
    [["3-2", "1"], "3-2 + 1"],
    [["1 lb 4 g", "1 lb"], "1 lb 4 g + 1 lb"],
    [["8 oz 8 oz", "8 oz"], "8 oz 8 oz + 8 oz"],
    // Two packets of a quarter ounce, or some of two and a quarter.
    [["2 1/4-oz packets", "1 packet"], "2 1/4-oz packets + 1 packet"],
  ])("%j stands side by side: %s", (amounts, all) => expect(sum(...amounts)).toBe(all));

  it("is said how many times when it is the same", () => {
    expect(sum("about 1 kg", "About 1 kg")).toBe("about 1 kg × 2");
    expect(sum("1-inch piece", "1-inch piece", "1")).toBe("1-inch piece × 2 + 1");
    // How many slices is anybody's guess, and so is how many large ones.
    expect(sum("200 g slices", "200 g slices")).toBe("200 g slices × 2");
    expect(sum("large", "large")).toBe("large × 2");
    // A scant liter is no thousand scant milliliters, nor a good dozen twelve good ones.
    expect(sum("1 scant liter", "1 scant liter")).toBe("1 scant liter × 2");
    expect(sum("1 scant litre", "1 scant litre")).toBe("1 scant litre × 2");
    expect(sum("1 good dl", "1 good dl")).toBe("1 good dl × 2");
    expect(sum("1 scant cl", "1 scant cl")).toBe("1 scant cl × 2");
    expect(sum("1 scant kg", "1 scant kg")).toBe("1 scant kg × 2");
    expect(sum("1 generous kilo", "1 generous kilo")).toBe("1 generous kilo × 2");
    expect(sum("1 good dozen", "1 good dozen")).toBe("1 good dozen × 2");
    expect(sum("1 scant cup", "1 scant cup")).toBe("2 scant cups");
  });

  it("says that there is more where one line has no amount", () => {
    expect(sum("1 tsp", undefined)).toBe("1 tsp + some");
    expect(sum(undefined, "1 tsp", undefined, "1 tsp")).toBe("2 tsp + some");
    expect(sum(undefined, undefined, undefined)).toBeUndefined();
  });
});

describe("for more people or for fewer", () => {
  it.each([
    ["2", 1.5, "3"],
    // No 3.33 eggs, and never too few.
    ["2", 5 / 3, "4"],
    // A computer has a little more than 2 1/3 here.
    ["1 cup", 7 / 3, "2 1/3 cups"],
    ["1", 4 / 3, "2"],
    ["3 large", 2, "6 large"],
    ["2-3", 1.5, "3-5"],
    ["half", 2, "1"],
    ["1 can (14 oz)", 1.5, "2 cans (14 oz each)"],
    ["2 (14 oz) cans", 2, "4 cans (14 oz each)"],
    ["2 cloves", 1.25, "3 cloves"],
    ["500 g", 1.5, "750 g"],
    ["200 g", 4 / 3, "270 g"],
    ["800 g", 4 / 3, "1.07 kg"],
    ["7 g", 1.5, "11 g"],
    ["2 g", 1.25, "2.5 g"],
    ["1 kg", 4 / 3, "1.34 kg"],
    ["1 cup", 4 / 3, "1 1/3 cups"],
    ["1 cup", 1.6, "1 2/3 cups"],
    ["1/2 cup", 1.5, "3/4 cup"],
    ["1/3 cup", 1.5, "1/2 cup"],
    ["1/4 cup", 0.5, "2 tbsp"],
    ["1 tbsp", 0.5, "1 1/2 tsp"],
    ["1 tsp", 1.25, "1 1/4 tsp"],
    ["1/4 tsp", 0.5, "1/4 tsp"],
    ["2 tbsp", 1.25, "2 1/2 tbsp"],
    ["2 tbsp", 4 / 3, "8 tsp"],
    ["1 lb", 1.5, "1 1/2 lb"],
    ["1 lb", 4 / 3, "1 1/2 lb"],
    ["1/2 lb", 0.25, "2 oz"],
    ["5 oz", 1.5, "7 1/2 oz"],
    ["a pinch", 2, "2 pinches"],
    ["1/2 stick", 1.5, "1 stick"],
    ["1 pint", 1.5, "1 1/2 pints"],
    ["about 1 kg", 1.5, "about 1 kg × 1 1/2"],
    ["about 1 kg", 0.5, "about 1 kg × 1/2"],
    ["2 cans (800 g)", 1.5, "2 cans (800 g) × 1 1/2"],
    ["a few sprigs", 1.6, "a few sprigs × 1.6"],
    ["a few sprigs", 5 / 3, "a few sprigs × 1 2/3"],
    ["a few sprigs", 7 / 6, "a few sprigs × 1.17"],
    ["a few sprigs", 1 / 7, "a few sprigs × 0.15"],
    ["a few sprigs", 2, "a few sprigs × 2"],
  ])("%s, %d times, is %s", (amount, factor, all) => expect(times(amount, factor)).toBe(all));

  it("adds up first and rounds once", () => {
    expect(sumOf([{ amount: "1", times: 4 / 3 }, { amount: "1", times: 4 / 3 }, { amount: "1", times: 4 / 3 }])).toBe("4");
    expect(sumOf([{ amount: "2 eggs", times: 1 }])).toBe("2 eggs");
  });

  // Whatever the sum, no kind of rounding buys less than what the lines say.
  it("never comes to less than the lines need", () => {
    const TSP: Record<string, number> = { cup: 48, cups: 48, tbsp: 3, tsp: 1 };
    const value = (text: string) => text.split(" ").reduce((all, one) => all + (one.includes("/") ? Number(one.split("/")[0]) / Number(one.split("/")[1]) : Number(one)), 0);
    const units = [["cup", 48], ["tbsp", 3], ["tsp", 1]] as const;
    for (const [unit, size] of units)
      for (const [other, otherSize] of units)
        for (const a of ["1/4", "1/3", "1/2", "2/3", "3/4", "1", "2", "7"])
          for (const factor of [0.25, 1 / 3, 0.5, 1, 1.25, 4 / 3, 1.5, 2, 7]) {
            const said = sumOf([{ amount: `${a} ${unit}`, times: factor }, { amount: `1 ${other}`, times: 1 }])!;
            const [, number, word] = /^(.+) (\w+)$/.exec(said)!;
            const [needs, gets] = [value(a) * size * factor + otherSize, value(number) * TSP[word]];
            expect(gets, said).toBeGreaterThanOrEqual(needs - 1e-6);
            // Nor much more: a third more at the most.
            expect(gets, said).toBeLessThanOrEqual(needs * 1.34);
          }
  });
});

describe("what is at home", () => {
  const line = (text: string): Needed => {
    const [, factor = "1", amount] = /^(?:(\d+) \* )?(.*)$/.exec(text)!;
    return { times: Number(factor), ...(amount !== "-" && { amount }) };
  };
  it.each([
    [["2"], ["1"], true],
    [["2"], ["1", "1"], true],
    [["2"], ["3"], false],
    [["1", "1"], ["2"], true],
    [["1 kg"], ["500 g", "2 * 250 g"], true],
    [["1 kg"], ["500 g", "2 * 260 g"], false],
    [["2-3"], ["3"], true],
    [["2-3"], ["2-4"], false],
    // Of another kind, nobody can tell.
    [["2 cans"], ["200 g"], false],
    [["2 cans", "200 g"], ["1 can"], true],
    [["2 * about 1 kg"], ["About 1 kg"], true],
    [["about 1 kg"], ["2 * about 1 kg"], false],
    [["1", "-"], ["1", "-"], true],
    [["1"], ["1", "-"], false],
  ])("%j is enough for %j: %s", (had, needed, isIt) => expect(isEnough(had.map(line), needed.map(line))).toBe(isIt));
});

// Lines by chance, always the same ones, of which this knows by itself how much each is.
describe("any lines together", () => {
  let seed = 7;
  const chance = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const oneOf = <T,>(from: readonly T[]): T => from[Math.floor(chance() * from.length)];
  const NUMBERS: readonly (readonly [string, number, number])[] = [
    ...([["1", 1], ["2", 2], ["3", 3], ["12", 12], ["1/4", 1 / 4], ["½", 1 / 2], ["2/3", 2 / 3], ["1 1/2", 3 / 2], ["1½", 3 / 2], ["2 ⅓", 7 / 3], ["1.25", 5 / 4], ["0,5", 1 / 2]] as const).map(([text, size]) => [text, size, size] as const),
    ["2-3", 2, 3],
    ["1 to 2", 1, 2],
  ];
  // How a line writes a unit, how a sum does, and how much of its kind that is.
  const UNITS: readonly (readonly [kind: string, size: number, ...names: string[]])[] = [
    ...([["weight", 1, " g", "g", " grams"], ["weight", 1000, " kg", "kg", " Kilo"], ["volume", 1, " ml"], ["volume", 10, " cl"], ["volume", 100, " dl"], ["volume", 1000, " l", " liters"]] as const),
    ...([["spoons", 1, " tsp", " t", " teaspoons"], ["spoons", 3, " tbsp", " T", " Tbsp."], ["spoons", 48, " cups", " cup", " c."], ["pounds", 1, " oz", " ounces"], ["pounds", 16, " lb", "lbs", " pounds"]] as const),
    ...([["fl oz", 1, " fl oz", " fl. oz"], ["pint", 1, " pints", " pint", " pt"], ["count", 1, ""], ["count", 12, " dozen"], ["large", 1, " large"], ["can", 1, " cans", " can"], ["clove", 1, " cloves", " clove"], ["package", 1, " packages", " package", " pkgs"]] as const),
  ];
  const CAN = "can of 14 oz";
  type Amount = { kind: string; low: number; high: number };
  function anyLine(): { text: string } & Amount {
    const [text, low, high] = oneOf(NUMBERS);
    if (chance() < 0.1) return { text: oneOf(["1 (14 oz) can", "1 can (14 oz)", "1 14-oz can"]), kind: CAN, low: 1, high: 1 };
    if (chance() < 0.1) return { text: oneOf(["1 lb 4 oz", "1 pound 4 ounces"]), kind: "pounds", low: 20, high: 20 };
    const [kind, size, ...names] = oneOf(UNITS);
    return { text: text + oneOf(names), kind, low: low * size, high: high * size };
  }

  const valueOf = (number: string) => number.split(" ").reduce((all, one) => all + (one.includes("/") ? Number(one.split("/")[0]) / Number(one.split("/")[1]) : Number(one)), 0);
  function readSum(text: string): Amount {
    const [, numbers, rest] = /^([\d./]+(?: \d\/\d)?(?:(?:-| to )[\d./]+(?: \d\/\d)?)?)(.*)$/.exec(text)!;
    const [low, high = low] = numbers.split(/-| to /).map(valueOf);
    if (/^ cans? \(14 oz(?: each)?\)$/.test(rest)) return { kind: CAN, low, high };
    const unit = UNITS.find(([, , ...names]) => names.includes(rest));
    if (!unit) throw new Error(`“${text}” is in no unit that this knows`);
    return { kind: unit[0], low: low * unit[1], high: high * unit[1] };
  }

  it("come to no less than they are, and each kind by itself", () => {
    for (let round = 0; round < 3_000; round++) {
      const lines = Array.from({ length: 1 + Math.floor(chance() * 6) }, () => ({ ...anyLine(), times: oneOf([1, 1, 1, 2, 1 / 2, 3 / 4, 7 / 4, 4 / 3, 5 / 3, 7 / 6, 9 / 8]) }));
      const said = sumOf(lines.map(({ text, times }) => ({ amount: text, times })))!;
      const about = `${lines.map(({ text, times }) => `${times} × ${text}`).join(", ")} is ${said}`;
      const needs = new Map<string, Amount>();
      for (const { kind, low, high, times } of lines) needs.set(kind, { kind, low: (needs.get(kind)?.low ?? 0) + low * times, high: (needs.get(kind)?.high ?? 0) + high * times });
      const got = said.split(" + ").map((part) => lines.find(({ text }) => text === part) ?? readSum(part));
      expect(got.map(({ kind }) => kind), about).toEqual([...needs.keys()]);
      for (const { kind, low, high } of got) {
        expect(low, about).toBeGreaterThanOrEqual(needs.get(kind)!.low - 1e-6);
        expect(high, about).toBeGreaterThanOrEqual(needs.get(kind)!.high - 1e-6);
        // Nor much more: a third, or one more of what nobody buys a part of.
        expect(high, about).toBeLessThanOrEqual(needs.get(kind)!.high * 1.34 + 1);
      }
    }
  });
});
