// Signs that nobody sees, which could hide words from whoever reads: those of no width,
// those that turn the text after them around, of control, of private use, and half ones.
// But for the two that belong to a picture before them, "🌶️" and "👩‍🍳": without them it is
// another text, and no longer the name of the Recipe or the Item that it is. "1️⃣" is made
// with the first of them too.
const UNSEEN = /(?![\n\t])(?!(?<=[0-9#*])\uFE0F(?=\u20E3))(?!(?<=(?!\p{Cn})\p{Extended_Pictographic})\uFE0F)(?!(?<=(?!\p{Cn})\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]?)\u200D(?=(?!\p{Cn})\p{Extended_Pictographic}))[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Co}\p{Cs}\p{Cn}]/gu;
export const seen = (text: string): string => text.replace(/\r\n?/g, "\n").replace(UNSEEN, "");

// The same of each text in a value of JSON, on its way to an Agent or from one: a person
// who looks at a Recipe sees all that the Agent reads there.
export function allSeen<T>(value: T): T {
  if (typeof value === "string") return seen(value) as T;
  if (Array.isArray(value)) return value.map(allSeen) as T;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, allSeen(one)])) as T;
}
