import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { ACCESS_LEVEL_NAMES, AREA_NAMES } from "../../convex/lib/accessRules";
import { WHO_ARE_YOU, type Offer } from "../../convex/lib/agentTalk";
import { PagePart, ShowErrorMessage, ShowNothingOnError, useNow } from "../design/notices";
import { toAccessOf } from "../lib/agentLink";
import { ASSISTANTS, READ_IN, type Assistant } from "../lib/assistants";
import { namesText } from "../lib/sharing";
import { clockText, formatWhenInYears } from "../lib/time";
import { Fold } from "./Fold";

const DAY_MS = 24 * 60 * 60_000;
// So many sentences of an Area are there at first.
const FIRST = 4;

type Viewer = Doc<"members">;
type Mine = FunctionReturnType<typeof api.yourAgent.mine>;
type InArea = Mine["areas"][number];

// What the Member's own Agent may do now, what to say to it, and for a Parent how to connect
// one. What works comes from the backend's rules (convex/yourAgent.ts), and nothing here says
// it a second time. A Child reads nothing here that asks them to get an assistant.
export function YourAgent({ viewer }: { viewer: Viewer }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Your Agent</h1>
        <p className="lede">An Agent is an AI assistant, such as ChatGPT or Claude, that is connected to ForteFamily. Yours acts here for you, and only as far as a Parent lets it.</p>
        {viewer.role === "child" && <p>The app of an assistant has a lowest age, and some are for adults only. Ask a Parent about it.</p>}
        <ShowNothingOnError what="last use of the Agent">
          <LastUse />
        </ShowNothingOnError>
      </div>
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function LastUse() {
  const at = useQuery(api.yourAgent.lastUse, {});
  const now = useNow(`${at}`);
  if (typeof at !== "number") return null;
  return <p className="meta">An assistant last used ForteFamily as your Agent on {formatWhenInYears(at, now)}.</p>;
}

function Content({ viewer }: { viewer: Viewer }) {
  const mine = useQuery(api.yourAgent.mine, {});
  if (!mine) return <p role="status" className="meta">Loading…</p>;
  const isParent = viewer.role === "parent";
  const hasAccess = mine.areas.some(({ level }) => level !== "off");
  return (
    <div className="columns">
      <div className="col">
        <WhatToSay mine={mine} hasAccess={hasAccess} viewer={viewer} />
      </div>
      <div className="col">
        {isParent && <Connect />}
        {(isParent || hasAccess) && (
          <>
            <WhatLeaves areas={mine.areas} hasAccess={hasAccess} />
            <Stop viewer={viewer} />
          </>
        )}
      </div>
    </div>
  );
}

// To the page where a Parent sets it, with their own Agent chosen. It stands alone: inside a
// sentence it would be too small for a thumb.
const ToAccess = ({ viewer, children }: { viewer: Viewer; children: string }) => (
  <Link {...toAccessOf(viewer._id)} className="text-link">
    {children}
  </Link>
);

// --- What it can do now. --------------------------------------------------------------

function WhatToSay({ mine, hasAccess, viewer }: { mine: Mine; hasAccess: boolean; viewer: Viewer }) {
  const isParent = viewer.role === "parent";
  const open = mine.areas.filter(({ say }) => say.length > 0);
  return (
    <>
      <div className="section">
        <h2>What you can say to it</h2>
        {!hasAccess ? (
          <p>Your Agent can do nothing: it is Off in every Area.</p>
        ) : (
          <>
            <p>These work with the Access that it has now. Say them to the assistant, in your own words.</p>
            {open.some(({ say }) => say.some(({ asks }) => asks)) && (
              <p>
                Where “{ASKED}” stands, it waits under Proposals until {isParent ? "you or another Parent" : "a Parent"} says yes.
              </p>
            )}
          </>
        )}
        {isParent && <ToAccess viewer={viewer}>Set its Access</ToAccess>}
      </div>
      {open.map((one) => (
        <Sentences key={one.area} name={AREA_NAMES[one.area]} level={ACCESS_LEVEL_NAMES[one.level]} say={one.say}>
          {one.area === "meetings" && <p className="meta">Everyone in the Family can read what it puts there, Children too.</p>}
        </Sentences>
      ))}
      {hasAccess && <Sentences name="Always" say={mine.anywhere} />}
      <WhatItCannot areas={mine.areas} hasAccess={hasAccess} isParent={isParent} />
    </>
  );
}

const ASKED = "A Parent is asked first";

function Sentences({ name, level, say, children }: { name: string; level?: string; say: Offer[]; children?: ReactNode }) {
  const [isAll, setIsAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button goes when it is pressed, so the focus moves on to the first sentence that came.
  useEffect(() => {
    if (isAll) (list.current?.children[FIRST] as HTMLElement | undefined)?.focus();
  }, [isAll]);
  // A button for a single one would take the same room.
  const isShort = say.length <= FIRST + 1;
  return (
    <div className="section">
      <h3 className="row-title">
        {name}
        {level && ` (${level})`}
      </h3>
      {children}
      <ul ref={list} aria-label={`What to say: ${name}`} className="list">
        {(isAll || isShort ? say : say.slice(0, FIRST)).map(({ words, asks }) => (
          <li key={words} tabIndex={-1}>
            <div className="row-main">
              <p>“{words}”</p>
              {asks && <p className="meta">{ASKED}</p>}
            </div>
          </li>
        ))}
      </ul>
      {!isShort && !isAll && (
        <button type="button" aria-label={`Show ${say.length - FIRST} more: ${name}`} onClick={() => setIsAll(true)} className="btn btn-quiet btn-accent">
          Show {say.length - FIRST} more
        </button>
      )}
    </div>
  );
}

const areaNames = (areas: InArea[]) => namesText(areas.map(({ area }) => AREA_NAMES[area]));

function WhatItCannot({ areas, hasAccess, isParent }: { areas: InArea[]; hasAccess: boolean; isParent: boolean }) {
  const again = areas.filter(({ asksAgain }) => asksAgain);
  const off = areas.filter(({ level, asksAgain, hasTools }) => level === "off" && !asksAgain && hasTools);
  const idle = areas.filter(({ level, hasTools, say }) => level !== "off" && hasTools && say.length === 0);
  const without = areas.filter(({ hasTools }) => !hasTools);
  // For a Child whose Agent is Off everywhere, that one sentence is enough.
  if (!isParent && !hasAccess) return null;
  return (
    <div className="section">
      <h2>What it cannot do</h2>
      <ul className="bullets">
        {idle.map(({ area, level }) => (
          <li key={area}>
            At {ACCESS_LEVEL_NAMES[level]} it can do nothing in {AREA_NAMES[area]}.
          </li>
        ))}
        {hasAccess && off.length > 0 && <li>It is Off in {areaNames(off)}.</li>}
        {again.length > 0 && <li>Its level in {areaNames(again)} is from a time when no Agent could do anything there. So it counts as Off until a Parent sets it again.</li>}
        {without.length > 0 && <li>No assistant can do anything in {areaNames(without)} yet, whatever its Access.</li>}
      </ul>
    </div>
  );
}

// --- How to connect one, for a Parent. ------------------------------------------------

const CONNECT = "Connect an assistant";

function Connect() {
  return (
    <PagePart
      what="The address"
      failed={(message, again) => (
        <div className="section">
          <h2>{CONNECT}</h2>
          {message}
          <button type="button" onClick={again} className="btn btn-secondary">
            Try again
          </button>
        </div>
      )}
    >
      <HowToConnect />
    </PagePart>
  );
}

function HowToConnect() {
  const address = useQuery(api.yourAgent.address, {});
  const [open, setOpen] = useState<string | null>(null);
  if (address === null)
    return (
      <div className="section">
        <h2>{CONNECT}</h2>
        <p>No assistant can connect to this copy of ForteFamily, because that is not set up.</p>
      </div>
    );
  const fold = (name: string) => ({ name, isOpen: open === name, onToggle: (isOpen: boolean) => setOpen(isOpen ? name : null) });
  return (
    <>
      <div className="section">
        <h2>{CONNECT}</h2>
        <p>Do this on a computer: open this page there, and the assistant in the browser. Many assistants cannot add a connection on a phone.</p>
        <Address address={address} />
        <ol className="flex list-decimal flex-col gap-2 pl-6">
          <li>Set under Access what it may do.</li>
          <li>In the settings of the assistant, look for connectors, plugins or apps, and add one of your own there. It is often called “custom”.</li>
          <li>Give it the name ForteFamily and the address from above.</li>
          <li>The sign-in page of ForteFamily opens. Sign in there the way you sign in here.</li>
          <li>Start a new conversation and ask: “{WHO_ARE_YOU.words}”</li>
        </ol>
        <p>After each change under Access, start a new conversation. In an old one the assistant may still go by what was there before.</p>
      </div>
      {ASSISTANTS.map((one) => (
        <Fold key={one.name} {...fold(`Steps for ${one.name}`)}>
          <StepsFor assistant={one} />
        </Fold>
      ))}
      <Fold {...fold("When it does not work")}>
        <Help />
      </Fold>
    </>
  );
}

function Address({ address }: { address: string | undefined }) {
  const field = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState("");
  async function copy() {
    setSaid("");
    try {
      await navigator.clipboard.writeText(address!);
      setSaid("Copied.");
    } catch {
      // The browser refuses it, or has no clipboard to write to, as on a page without https.
      field.current?.focus();
      field.current?.select();
      setSaid("Your browser did not copy it. The address is marked: copy it yourself.");
    }
  }
  return (
    <>
      <div className="add-line">
        <input ref={field} type="text" readOnly aria-label="The address for an assistant" value={address ?? ""} onFocus={(e) => e.target.select()} className="input" />
        <button type="button" disabled={address === undefined} aria-label={address === undefined ? undefined : "Copy the address"} onClick={() => void copy()} className="btn btn-secondary">
          {address === undefined ? "Loading…" : "Copy"}
        </button>
      </div>
      <p role="status" className="meta">
        {said}
      </p>
    </>
  );
}

function StepsFor({ assistant: { name, maker, isTried, needs, steps, remove, help } }: { assistant: Assistant }) {
  return (
    <>
      <p>{needs}</p>
      <p>
        {isTried ? `Somebody has connected ${name} to ForteFamily, and it works.` : `Nobody has tried ${name} with ForteFamily yet.`} These steps are from the help page of {maker} in {READ_IN}
        {isTried && ", and nobody has gone through them as they stand here"}. If your menus have other names, go by the steps above.
      </p>
      <ol className="flex list-decimal flex-col gap-2 pl-6">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p>To take it away again: {remove}</p>
      <a href={help} target="_blank" rel="noopener noreferrer" className="text-link">
        Help page of {maker} for {name}
      </a>
    </>
  );
}

function Help() {
  const now = useNow();
  // The limits go by the days of UTC.
  const again = clockText((Math.floor(now / DAY_MS) + 1) * DAY_MS);
  return (
    <ul aria-label="What the assistant says, and what to do" className="list">
      <Trouble says="It is not connected, or the sign-in does not come to an end">Remove ForteFamily in the assistant and add it again. Finish the sign-in in the same browser. If that fails too, do it in a private window. It can take more than one try.</Trouble>
      <Trouble says="The sign-in is not linked to a Member">You signed in with another account than here. Remove ForteFamily in the assistant, add it again, and sign in the way you sign in here.</Trouble>
      <Trouble says="No Access, or no changes">It may not do that. Set it under Access, and then start a new conversation.</Trouble>
      <Trouble says="It does not know ForteFamily, or something that this page names">Start a new conversation and say “in ForteFamily”. In some assistants you turn a connection on in each conversation, or refresh it in the settings.</Trouble>
      <Trouble says="It met a limit">An Agent can do only so much in a minute and on a day. If the day is used up, it goes on at {again}. Meanwhile you can go on in ForteFamily itself.</Trouble>
    </ul>
  );
}

function Trouble({ says, children }: { says: string; children: ReactNode }) {
  return (
    <li>
      <div className="row-main">
        <p className="row-title">{says}</p>
        <p>{children}</p>
      </div>
    </li>
  );
}

// --- What leaves the Family, and how it stops. ----------------------------------------

function WhatLeaves({ areas, hasAccess }: { areas: InArea[]; hasAccess: boolean }) {
  const read = areas.filter(({ reads }) => reads);
  return (
    <div className="section">
      <h2>What leaves the Family</h2>
      <p>What your Agent reads here goes to the company that makes the assistant. Then the rules of that company hold for it, and ForteFamily cannot take it back.</p>
      <p>
        {hasAccess
          ? `Now it can read who is in the Family and who is a Parent or a Child, and what became of its Proposals.${read.length > 0 ? ` It can also read what is in ${areaNames(read)}, from everyone in the Family.` : ""}`
          : "Now it can read your name, whether you are a Parent or a Child, and that it is Off in every Area."}
      </p>
    </div>
  );
}

function Stop({ viewer }: { viewer: Viewer }) {
  const isParent = viewer.role === "parent";
  return (
    <div className="section">
      <h2>How to stop it</h2>
      <ul className="bullets">
        <li>
          {isParent ? "Set your Agent to Off in every Area under Access." : "A Parent can set your Agent to Off in every Area."} From then on it changes nothing here, and reads no more than your name, whether you are a Parent or a Child, and that it is Off. That holds for each assistant you use.
        </li>
        <li>To stop one assistant only, remove ForteFamily in the settings of that assistant. ForteFamily cannot tell how long its sign-in holds after that. To be sure, your Agent has to be Off.</li>
        <li>When you sign out here, an assistant can still go on: ForteFamily cannot sign it out.</li>
      </ul>
      {isParent && <ToAccess viewer={viewer}>Go to Access</ToAccess>}
    </div>
  );
}
