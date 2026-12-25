import { Link } from "react-router-dom";
import type { Doc } from "../../convex/_generated/dataModel";
import { Icon, type IconName } from "../design/Icon";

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
  const setup: Entry[] = [
    { to: "/notifications", icon: "bell", title: "Notifications", about: "On this device" },
    { to: "/training/connections", icon: "plug", title: "Connections", about: "Your outside services" },
  ];
  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">More</h1>
      <Entries title="Family" entries={family} />
      <Entries title="Setup" entries={setup} />
    </section>
  );
}

function Entries({ title, entries }: { title: string; entries: Entry[] }) {
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ul aria-label={title} className="divide-y divide-stone-200 rounded-lg bg-white">
        {entries.map((entry) => (
          <li key={entry.to}>
            <Link to={entry.to} className="flex min-h-16 items-center gap-4 rounded-lg px-4 py-2 hover:bg-stone-100">
              <Icon name={entry.icon} className="h-6 w-6 text-brand-700" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{entry.title}</span>{" "}
                <span className="block text-sm text-stone-600">{entry.about}</span>
              </span>
              <span aria-hidden="true" className="text-xl text-stone-500">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
