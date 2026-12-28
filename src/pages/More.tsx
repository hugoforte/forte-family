import { Link } from "react-router-dom";
import type { Doc } from "../../convex/_generated/dataModel";
import { knownTheme } from "../../convex/lib/themes";
import { areaOf } from "../design/area";
import { useAreas } from "../design/areas";
import { Icon, type IconName } from "../design/Icon";
import { ShowNothingOnError } from "../design/notices";
import { THEMES } from "../design/themes";

type Entry = { to: string; icon: IconName; title: string; about: string };

// Every page that has no tab of its own.
export function More({ viewer }: { viewer: Doc<"members"> }) {
  const isParent = viewer.role === "parent";
  const family: Entry[] = [
    { to: "/family", icon: "family", title: "Family", about: isParent ? "Parents and Children, add a Member" : "Parents and Children" },
    ...(isParent
      ? ([
          { to: "/access", icon: "access", title: "Access", about: "What Members and Agents may do" },
          { to: "/activity", icon: "activity", title: "Activity", about: "Who changed what" },
        ] satisfies Entry[])
      : []),
  ];
  const theme = knownTheme(viewer.theme);
  const setup: Entry[] = [
    { to: "/theme", icon: "palette", title: "Theme", about: theme ? THEMES[theme].name : "The Family's" },
    { to: "/notifications", icon: "bell", title: "Notifications", about: "On this device" },
    { to: "/training/connections", icon: "plug", title: "Connections", about: "Your outside services" },
    { to: "/agent", icon: "agent", title: "Your Agent", about: isParent ? "What an AI assistant can do here" : "What it may do here" },
  ];
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>More</h1>
      </div>
      <div className="columns">
        <div className="col">
          <ShowNothingOnError what="list of Areas">
            <Areas />
          </ShowNothingOnError>
          <Entries title="Family" entries={family} />
        </div>
        <div className="col">
          <Entries title="Setup" entries={setup} />
        </div>
      </div>
    </section>
  );
}

// The Areas that have no tab, but for one a Parent turned Off for this Member.
function Areas() {
  const areas = useAreas();
  if (areas.length === 0) return null;
  return <Entries title="Areas" entries={areas.map(({ name, ...area }) => ({ ...area, title: name }))} />;
}

function Entries({ title, entries }: { title: string; entries: Entry[] }) {
  return (
    <div className="section">
      <h2>{title}</h2>
      <ul aria-label={title} className="list">
        {entries.map((entry) => (
          <li key={entry.to}>
            <Link to={entry.to} className="row" data-area={areaOf(entry.to)}>
              <span className="row-icon">
                <Icon name={entry.icon} />
              </span>
              <span className="row-main">
                <span className="row-title subline">{entry.title}</span> <span className="meta subline">{entry.about}</span>
              </span>
              <span aria-hidden="true" className="chev">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
