// Whether a Note looks as if it holds a password or a code (ADR-0025). It only makes the
// form say a sentence, and stops nobody: it knows a word such as "PIN" with something
// beside it that looks like one, and no more. What it does with everyday Notes is in
// secretHint.test.ts. Nothing of the text goes anywhere from here.

const PASSWORDS = ["password", "passwords", "passcode", "passphrase", "pwd", "pin", "pins"];
const CODES = ["code", "codes"];
// These are more often about the thing itself than about what opens it.
const LOCKS = ["alarm", "combination", "combo"];

// The codes that everyone may know.
const OPEN_CODES = "zip area postal post country dial dress color paint error bar qr discount promo coupon gift tracking model part order product building tax source reference booking recipe".split(" ");
const AFTER_A_NUMBER = "cm mm m km g kg ml l oz lb lbs inch inches feet ft v volt volts w watt watts am pm % min mins minutes hours days weeks months years people times pages pieces steps euro euros dollars".split(" ");
const BEFORE_A_NUMBER = "at for until call phone dial room page model size since in".split(" ");
// Where one is kept, or that there is none.
const NO_SECRETS = "1password bitwarden lastpass dashlane keepass keychain none unknown changed same below above".split(" ");

const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%!?#*]+$/gu, "");
const isYear = (word: string) => /^(19|20)\d\d$/.test(word);
const isLockNumber = (word: string) => /^\d{1,2}([-–.]\d{1,2}){2,3}$/.test(word);
const isDigits = (word: string) => /^\d{3,8}$/.test(word) || isLockNumber(word);
const isMixed = (word: string) => word.length >= 5 && /\d/.test(word) && /\p{L}/u.test(word) && !/^\d+(st|nd|rd|th|[a-z]{1,2})$/i.test(word) && !word.includes("/");

type Line = { raw: string[]; words: string[] };
const lineOf = (text: string): Line => {
  const raw = text.trim().split(/\s+/).filter(Boolean);
  return { raw, words: raw.map((word) => bare(word).toLowerCase()) };
};

// "555 123 4567" is a number to call, however it is written.
function isPhone({ words }: Line, at: number): boolean {
  const isPart = (word: string | undefined) => word !== undefined && /^\+?[\d()-]+$/.test(word);
  let [from, to] = [at, at];
  while (isPart(words[from - 1])) from--;
  while (isPart(words[to + 1])) to++;
  return from !== to && words.slice(from, to + 1).join("").replace(/\D/g, "").length >= 7;
}

function isSecret(line: Line, at: number, keyword: number): boolean {
  const { raw, words } = line;
  const word = words[at];
  const isLock = LOCKS.includes(words[keyword]);
  if (NO_SECRETS.includes(word) || /[$€£]/.test(raw[at])) return false;
  if (isMixed(word)) return !isLock;
  if (!isDigits(word) || isPhone(line, at)) return false;
  if (AFTER_A_NUMBER.includes(words[at + 1] ?? "") || BEFORE_A_NUMBER.includes(words[at - 1] ?? "")) return false;
  // A year counts only right after the word: "PIN 1998", "the code is 2004".
  const between = words.slice(keyword + 1, at).filter((one) => one !== "" && one !== "is");
  return !isYear(word) || (!isLock && at > keyword && between.length === 0);
}

// The password that guests get, which is there to be handed out: "guest password", "guest
// Wi-Fi: Marlowe, password" and "password for our guests". With guests elsewhere in the
// line it is that of the house, and what opens a door for them is as secret as any other.
const NETWORKS = "network wi-fi wifi wlan internet".split(" ");
function isForGuests({ raw, words }: Line, keyword: number): boolean {
  if (!/^passwords?$/.test(words[keyword])) return false;
  const isNetworkAt = (guest: number) => NETWORKS.includes(words[guest + 1]);
  const guest = Math.max(words.lastIndexOf("guest", keyword), words.lastIndexOf("guests", keyword));
  const isNearGuest = guest >= 0 && (guest === keyword - 1 || (isNetworkAt(guest) && keyword - guest <= 4));
  // In one sentence.
  if (isNearGuest && !raw.slice(guest, keyword).some((word) => /[.!?;]$/.test(word))) return true;
  return words[keyword + 1] === "for" && [keyword + 2, keyword + 3].some((i) => words[i] === "guests" || (words[i] === "guest" && isNetworkAt(i)));
}

// Where the line has a word for something secret, but for the codes that are not.
const isKeyword = (line: Line, i: number): boolean => {
  const word = line.words[i];
  return (PASSWORDS.includes(word) && !isForGuests(line, i)) || LOCKS.includes(word) || (CODES.includes(word) && !OPEN_CODES.includes(line.words[i - 1] ?? ""));
};
const keywordsOf = (line: Line): number[] => line.words.flatMap((_, i) => (isKeyword(line, i) ? [i] : []));

// "Password: fluffy", with that one word at the end of the line.
function isGiven({ raw, words }: Line, keyword: number): boolean {
  if (!PASSWORDS.includes(words[keyword])) return false;
  const rest = words.slice(keyword + 1).filter((word) => word !== "");
  const isTold = /[:=]$/.test(raw[keyword]) || rest[0] === "is" || raw[keyword + 1] === "=";
  const last = rest.at(-1) ?? "";
  return isTold && rest.length === (rest[0] === "is" ? 2 : 1) && last.length >= 4 && !NO_SECRETS.includes(last);
}

// What stands before the word counts only up to a comma: "Lego 42115, pin badges".
const [BEFORE, AFTER] = [4, 5];
const isNear = ({ raw }: Line, at: number, keyword: number): boolean =>
  at > keyword ? at <= keyword + AFTER : at < keyword && at >= keyword - BEFORE && !raw.slice(at, keyword).some((word) => /[,;.!?]$/.test(word));
const isInLine = (line: Line): boolean => keywordsOf(line).some((keyword) => isGiven(line, keyword) || line.words.some((_, at) => isNear(line, at, keyword) && isSecret(line, at, keyword)));

export function looksLikeSecret(title: string, text: string): boolean {
  const [head, ...lines] = [title, ...text.split(/\r?\n/)].map(lineOf);
  if ([head, ...lines].some(isInLine)) return true;
  // "Garage code" as the title or as a line, and what it is on the next one.
  let before = head;
  return lines.filter(({ words }) => words.length > 0).some((line) => {
    const above = [head, before];
    before = line;
    return line.words.length === 1 && above.some((one) => keywordsOf(one).some((keyword) => isSecret({ raw: [one.raw[keyword], line.raw[0]], words: [one.words[keyword], line.words[0]] }, 1, 0)));
  });
}
