import type { Doc } from "../../convex/_generated/dataModel";

export function Home({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="space-y-2 pt-4">
      <h1 className="break-words text-2xl font-semibold">Hi, {viewer.name.split(" ")[0]}</h1>
      <p className="text-stone-600">Calendar, Tasks, Chores and more arrive here slice by slice.</p>
    </section>
  );
}
