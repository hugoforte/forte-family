type Aged = { _id: string; lastReadAt?: number; freshUntil?: number; trouble?: string; [field: string]: unknown };

// Calendars as a test writes them, each with how old its copy is, as the two
// answers that the backend gives: the Events come without the age.
export const withoutAge = (calendars: readonly Aged[]) => calendars.map(({ lastReadAt: _read, freshUntil: _until, trouble: _trouble, ...c }) => c);
export const copiesOf = (calendars: readonly Aged[]) => calendars.map(({ _id, lastReadAt, freshUntil, trouble }) => ({ _id, lastReadAt, freshUntil, trouble }));
