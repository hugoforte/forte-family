// Whether some words name a Member. What the Family Meeting shows of a Task that is not done
// never says whose it is (ADR-0021), and its title could: a form warns of that, and a list
// leaves such a one out. Nobody can know a nickname, or who "my room" is about.

export const firstName = (name: string): string => name.trim().split(/\s+/)[0];

// Without accents: "Zoe" is typed for Zoë as well.
const wordsOf = (text: string) => ` ${(text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;

// By their first name, also one of two parts, as "Anna-Lena" is, when they are side by side.
// "Robins room" is about Robin too.
export const namesMember = (text: string, names: readonly string[]): boolean => {
  const words = wordsOf(text);
  return names.some((name) => {
    const first = wordsOf(firstName(name)).trimEnd();
    return first !== "" && (words.includes(`${first} `) || words.includes(`${first}s `));
  });
};
