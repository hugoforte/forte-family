// What an Agent's edit replaced (schema: earlierVersions), so a Parent can
// put it back from the Activity: ADR-0005 lets an Agent at Act make only
// changes that can be undone, and an edit can empty a record as surely as a
// delete. A Member's own edits keep nothing; they made the change themselves.
// activity.putBack applies it.
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";

export type RecordKind = Doc<"earlierVersions">["kind"];

// Every change to a record, and deleting it, drops what could be put back:
// putting back is only for the record as the Agent's edit left it.
export async function dropEarlierVersions(ctx: MutationCtx, kind: RecordKind, recordId: string): Promise<void> {
  const rows = await ctx.db
    .query("earlierVersions")
    .withIndex("by_record", (q) => q.eq("kind", kind).eq("recordId", recordId))
    .take(10);
  for (const row of rows) {
    const entry = await ctx.db.get("activity", row.activityId);
    if (entry?.earlierVersionId === row._id) await ctx.db.patch("activity", entry._id, { earlierVersionId: undefined });
    await ctx.db.delete("earlierVersions", row._id);
  }
}

// After an edit, called with the edit's Activity entry. A Member's edit
// drops what was kept. An Agent's (or the Family Agent's) keeps the fields
// it replaced, or, after an earlier Agent edit still kept, the record as it
// was before that first one, so a second edit never replaces the copy a
// Parent would put back. version is the record's version right after the edit.
export async function keepEarlierVersion(
  ctx: MutationCtx,
  editor: Caller,
  activityId: Id<"activity">,
  kind: RecordKind,
  recordId: string,
  version: number,
  fields: Record<string, unknown>,
): Promise<void> {
  if (editor.kind === "member") return await dropEarlierVersions(ctx, kind, recordId);
  const [kept] = await ctx.db
    .query("earlierVersions")
    .withIndex("by_record", (q) => q.eq("kind", kind).eq("recordId", recordId))
    .take(1);
  if (kept) {
    const entry = await ctx.db.get("activity", kept.activityId);
    if (entry?.earlierVersionId === kept._id) await ctx.db.patch("activity", entry._id, { earlierVersionId: undefined });
    await ctx.db.patch("earlierVersions", kept._id, { activityId, version });
    await ctx.db.patch("activity", activityId, { earlierVersionId: kept._id });
    return;
  }
  const earlierVersionId = await ctx.db.insert("earlierVersions", { activityId, kind, recordId, version, fields: JSON.stringify(fields) });
  await ctx.db.patch("activity", activityId, { earlierVersionId });
}
