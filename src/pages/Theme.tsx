import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { knownTheme, THEME_IDS, themeFor, type ThemeId } from "../../convex/lib/themes";
import { THEMES } from "../design/themes";
import { userMessage } from "../lib/errors";
import { setMode, showTheme, useMode, type Mode } from "../lib/look";

const MODE_NAMES: [Mode, string][] = [
  ["device", "Auto"],
  ["light", "Light"],
  ["dark", "Dark"],
];

export function Theme({ viewer }: { viewer: Doc<"members"> }) {
  const family = useQuery(api.family.get, {});
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Theme</h1>
        <p className="lede">How ForteFamily looks for you. Everyone in the Family picks their own.</p>
      </div>
      {family !== undefined && (
        <div className="columns">
          <div className="col">
            <OwnTheme own={viewer.theme} familyTheme={family?.theme} />
          </div>
          <div className="col">
            <LightOrDark />
            {viewer.role === "parent" && <FamilyTheme saved={themeFor(undefined, family?.theme)} />}
          </div>
        </div>
      )}
    </section>
  );
}

// A choice the backend keeps. What is picked shows at once, with word that it
// is being saved, and goes back to what is saved when the backend refuses it.
// Offline the change waits: Convex sends it once the device is online again.
// The word that it is saved stays only while it is so: another device, or the
// other Parent, may change it while this page is open.
function useSavedChoice<T>(saved: T, save: (value: T) => Promise<unknown>, what: string, done: (value: T) => string) {
  const [pick, setPick] = useState<{ value: T } | null>(null);
  const [message, setMessage] = useState<ReactNode>(null);
  const [kept, setKept] = useState<{ value: T } | null>(null);
  const newest = useRef(0);

  useEffect(() => {
    if (!pick) return;
    const timer = setTimeout(
      () => setMessage(<p role="status" className="form-msg">Not saved yet. Is this device online? It is saved when it is, if ForteFamily stays open.</p>),
      4000,
    );
    return () => clearTimeout(timer);
  }, [pick]);

  async function choose(value: T) {
    const turn = ++newest.current;
    setPick({ value });
    setMessage(<p role="status" className="form-msg">Saving…</p>);
    let refused: ReactNode = null;
    try {
      await save(value);
    } catch (err) {
      refused = <p role="alert" className="form-msg alert-msg">{`${what} was not saved. ${userMessage(err)}`}</p>;
    }
    // A later pick has its own answer coming.
    if (turn !== newest.current) return;
    setPick(null);
    setMessage(refused);
    setKept(refused ? null : { value });
  }

  const word = kept && kept.value === saved ? <p role="status" className="form-msg status-msg">{done(saved)}</p> : null;
  return { value: pick ? pick.value : saved, choose, message: message ?? word };
}

function OwnTheme({ own, familyTheme }: { own: string | undefined; familyTheme: string | undefined }) {
  const setTheme = useMutation(api.members.setTheme);
  const familys = THEMES[themeFor(undefined, familyTheme)].name;
  const { value, choose, message } = useSavedChoice<ThemeId | null>(
    knownTheme(own) ?? null,
    (theme) => setTheme({ theme }),
    "Your theme",
    (theme) => (theme ? `Your theme is ${THEMES[theme].name}.` : `You have the Family's theme, ${familys}.`),
  );

  // The app wears what is picked while it is being saved, and what is saved
  // once this page is left (ThemeSync shows what is saved, and runs first).
  const saved = themeFor(own, familyTheme);
  const worn = themeFor(value ?? undefined, familyTheme);
  useLayoutEffect(() => showTheme(worn), [worn, saved]);
  const latest = useRef(saved);
  latest.current = saved;
  useLayoutEffect(() => () => showTheme(latest.current), []);

  return (
    <Group title="Your theme">
      <div className="theme-picks">
        {THEME_IDS.map((id) => (
          <ThemePick key={id} name={THEMES[id].name} about={THEMES[id].about} checked={value === id} onPick={() => void choose(id)}>
            <span className="theme-picture">
              <img src={THEMES[id].light} alt="" width="390" height="560" loading="lazy" />
              <img src={THEMES[id].dark} alt="" width="390" height="560" loading="lazy" className="theme-picture-dark" />
            </span>
          </ThemePick>
        ))}
        <ThemePick name="The Family's theme" about={`${familys} now. It changes when a Parent changes it.`} checked={value === null} onPick={() => void choose(null)} />
      </div>
      {message}
    </Group>
  );
}

function ThemePick({ name, about, checked, onPick, children }: { name: string; about: string; checked: boolean; onPick: () => void; children?: ReactNode }) {
  const id = useId();
  return (
    <label className={children ? "theme-pick" : "theme-pick wide"}>
      {children}
      <span className="theme-words">
        <input type="radio" name="theme" checked={checked} onChange={onPick} aria-labelledby={`${id}name`} aria-describedby={`${id}about`} />
        <span className="row-main">
          <span id={`${id}name`} className="row-title subline">
            {name}
          </span>
          <span id={`${id}about`} className="meta subline">
            {about}
          </span>
        </span>
      </span>
    </label>
  );
}

function LightOrDark() {
  const mode = useMode();
  const [kept, setKept] = useState(true);
  return (
    <Group title="Light or dark" card>
      <p className="meta">On this device only. Auto follows the device.</p>
      <Radios name="mode" options={MODE_NAMES} value={mode} onPick={(value) => setKept(setMode(value))} />
      {!kept && <p role="alert" className="form-msg alert-msg">This browser keeps nothing for ForteFamily, so this lasts until you close it.</p>}
    </Group>
  );
}

function FamilyTheme({ saved }: { saved: ThemeId }) {
  const setTheme = useMutation(api.family.setTheme);
  const { value, choose, message } = useSavedChoice(
    saved,
    (theme) => setTheme({ theme }),
    "The Family's theme",
    (theme) => `The Family's theme is ${THEMES[theme].name}.`,
  );
  return (
    <Group title="The Family's theme" card>
      <p className="meta">For everyone who has not picked their own, and for the sign-in page after a Member signs out.</p>
      <Radios name="familyTheme" options={THEME_IDS.map((id) => [id, THEMES[id].name])} value={value} onPick={(theme) => void choose(theme)} />
      {message}
    </Group>
  );
}

// A group of radio buttons under its heading, which names it.
function Group({ title, card, children }: { title: string; card?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={card ? "card" : "section"}>
      <h2 id={id}>{title}</h2>
      {children}
    </div>
  );
}

function Radios<T extends string>({ name, options, value, onPick }: { name: string; options: [T, string][]; value: T; onPick: (value: T) => void }) {
  return (
    <div className="radios">
      {options.map(([option, label]) => (
        <label key={option}>
          <input type="radio" name={name} checked={value === option} onChange={() => onPick(option)} />
          {label}
        </label>
      ))}
    </div>
  );
}
