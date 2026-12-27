import { openForm } from "./openForm";
import type { OpenItem } from "./shoppingChanges";

// The form of an Item on the Shopping List that is open, in the place of its row.

export type TypedItem = { name: string; amount: string };

export const {
  Provider: OpenItemProvider,
  useOpen: useOpenItem,
  useUnsaved: useUnsavedItem,
} = openForm<OpenItem, TypedItem>({
  typedOf: (item) => ({ name: item?.name ?? "", amount: item?.amount ?? "" }),
  isSame: (a, b) => a.name.trim() === b.name.trim() && a.amount.trim() === b.amount.trim(),
});
