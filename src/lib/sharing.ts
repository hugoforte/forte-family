// What Sharing in Health says, in one place, so that the Member who shares, the
// Parent who says yes and the page of what is shared never say two things.
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { documentKindName } from "../../convex/lib/documentRules";
import type { SharedWhat } from "../../convex/lib/shareRules";
import { visitTitle } from "../../convex/lib/visitRules";
import { kindName } from "./health";

// What another Member reads of what is shared, as the backend gives it to both.
export type Seen = FunctionReturnType<typeof api.health.shared>["seen"];

// Which kind or record the form is to share, and whose: in the state of the
// navigation, never in the address.
export type ToShare = { whose: string; what: SharedWhat; of: string };

export const namesText = (names: string[]): string => new Intl.ListFormat("en").format(names);

export function seenName(seen: Seen): string {
  switch (seen.what) {
    case "kind":
      return kindName(seen.kind);
    case "visit":
      return visitTitle(seen);
    case "medication":
      return seen.name;
    case "document":
      return `${documentKindName(seen.kind)} ${seen.title}`;
  }
}

// What goes along, what does not, and what will. healthAccess.ts decides it
// (partOf, readShared), and healthShares.test.ts holds it to these words. What a
// Child asks to share is shared when a Parent says yes, not when they ask.
const GOES_ALONG: Record<SharedWhat, string[]> = {
  kind: ["They see each value added once it is shared, also next week or next year, until it is stopped.", "They see no value from before that, and none from a report."],
  visit: ["They do not see its note, nor that there is one.", "If the Visit changes, they see the change."],
  medication: ["They do not see which Doses were taken, nor its Reminder.", "If the Medication changes or is stopped, they see that too."],
  document: ["They can open the whole file, with every name, date and value in it.", "They do not see the list of values typed in from it.", "If its title or its date changes, they see that too."],
};
export const goesAlong = ({ what }: Seen): string[] => GOES_ALONG[what];

export const CANNOT_UNSEE = "What someone saw until then, or took a picture of, cannot be taken back.";
