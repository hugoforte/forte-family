// A pasted list, one Task or one Item a line, read on this device before anything is
// sent: what each line becomes, what is taken away from it, and which ones are left
// out.
import { MAX_TASK_TITLE, wordsOf } from "../../convex/lib/taskRules";

// One line of the text, by its number there. `without` is the bullet, number and
// checkbox that stood before the title, and `hidden` how many signs were in it that
// nobody can see.
export type Line = { number: number; title: string; without: string; hidden: number };

export type ReadList = {
  lines: Line[];
  // How many hold no word, but signs at most.
  empty: number;
  // Those that somebody ticked already.
  done: Line[];
  tooLong: Line[];
  // Whether any line begins with a bullet, a number or a checkbox.
  hasMarks: boolean;
};

const LINE_ENDS = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;
// Control signs, half an emoji, spaces of no width, and those that turn the text
// after them around, which would go on past the title. Not what joins an emoji or
// parts the letters of a word.
const HIDDEN = /[\0-\x08\x0E-\x1F\x7F-\x9F\u00AD\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF]|\p{Cs}/gu;
const WORD = /[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

// Each needs a space after it, but for the signs that stand nowhere else: the round
// and square bullets, boxes and ticks. U+F0B7 and U+F0A7 are the bullets of a word
// processor. BOX holds in its group one that is ticked.
const BULLET = /^(?:[-*+–—](?= |$)|[•◦‣⁃▪▫●○■□►➤·∙\uF0B7\uF0A7])/u;
const NUMBER = /^(\d{1,3})[.)](?= |$)/;
const BOX = /^(?:\[ ?\](?= |$)|☐\uFE0F?|(\[[xX]\](?= |$)|[☑☒✓✔]\uFE0F?))/u;

type Marks = { bullet: string; number?: { sign: string; value: number }; afterBullet: string };

function marksOf(text: string): Marks {
  const bullet = BULLET.exec(text)?.[0] ?? "";
  const afterBullet = text.slice(bullet.length).trimStart();
  const found = NUMBER.exec(afterBullet);
  return { bullet, afterBullet, ...(found && { number: { sign: found[0], value: Number(found[1]) } }) };
}

export function readLines(text: string, keepMarks = false, longest = MAX_TASK_TITLE): ReadList {
  const read: ReadList = { lines: [], empty: 0, done: [], tooLong: [], hasMarks: false };
  if (text === "") return read;
  const raw = text.split(LINE_ENDS);
  // The end of the last line begins no other one.
  if (raw.length > 1 && raw.at(-1) === "") raw.pop();
  const cleaned = raw.map((line, i) => {
    let hidden = 0;
    const seen = line.replace(HIDDEN, () => (hidden++, "")).replace(/\s+/g, " ").trim();
    return { number: i + 1, seen, hidden, marks: marksOf(seen) };
  });
  // A number is taken away where the lines count up, as 1, 2, 3, and before a checkbox:
  // not from a date, and not from one alone.
  const numbered = cleaned.flatMap(({ number, marks }) => (marks.number ? [{ number, value: marks.number.value }] : []));
  const counted = new Set(numbered.filter(({ value }, i) => numbered[i - 1]?.value === value - 1 || numbered[i + 1]?.value === value + 1).map(({ number }) => number));

  for (const { number, seen, hidden, marks } of cleaned) {
    if (!WORD.test(seen)) {
      read.empty++;
      continue;
    }
    const { bullet, afterBullet } = marks;
    const sign = marks.number?.sign ?? "";
    const isMark = counted.has(number) || sign === afterBullet || BOX.test(afterBullet.slice(sign.length).trimStart());
    const counts = isMark ? sign : "";
    const afterNumber = afterBullet.slice(counts.length).trimStart();
    const box = BOX.exec(afterNumber);
    const without = [bullet, counts, box?.[0] ?? ""].filter((mark) => mark !== "").join(" ");
    const title = afterNumber.slice(box?.[0].length ?? 0).trimStart();
    if (!WORD.test(title)) {
      read.empty++;
      continue;
    }
    if (without !== "") read.hasMarks = true;
    const line = keepMarks ? { number, title: seen, without: "", hidden } : { number, title, without, hidden };
    if (!keepMarks && box?.[1]) read.done.push(line);
    else if (line.title.length > longest) read.tooLong.push(line);
    else read.lines.push(line);
  }
  return read;
}

// What is there already, where the list goes: the words of its open Tasks or Items,
// and how many more it takes.
export type There = { titles: readonly string[]; room: number };

// Which lines come in: the first ones, as many as there is room for. `same` are those
// whose words are there already, in an open Task or Item or further up in the list.
// They are left out, or come in too when somebody wants them `again`. The server does
// the same (insertLines in convex/lib/tasks.ts, and bringIn in convex/lib/shopping.ts).
export function choose<L extends Pick<Line, "title">>(lines: readonly L[], { titles, room }: There, again: boolean): { comes: L[]; same: L[]; over: L[] } {
  const words = new Set(titles.map(wordsOf));
  const same: L[] = [];
  const wanted = lines.filter((line) => {
    const isSame = words.has(wordsOf(line.title));
    if (isSame) same.push(line);
    words.add(wordsOf(line.title));
    return again || !isSame;
  });
  return { comes: wanted.slice(0, room), same, over: wanted.slice(room) };
}
