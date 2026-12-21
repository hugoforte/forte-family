import type { Doc } from "../../convex/_generated/dataModel";

export function Home({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="space-y-2 pt-4">
      <h1 className="break-words text-2xl font-semibold">Hi, {viewer.name.split(" ")[0]}</h1>
      <p className="text-stone-600">Chores are here. Calendar, Tasks and more arrive slice by slice.</p>
    </section>
  );
}
