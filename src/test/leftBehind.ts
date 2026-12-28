import { vi } from "vitest";

// The router gives each address a random key, which can hold "38" by chance. It
// is the `key` of a location and of an entry of the history, and of nothing
// that a page hands on in their state.
const isOfRouter = (holder: object): boolean => ("pathname" in holder && "state" in holder) || ("usr" in holder && "idx" in holder);

// What a page leaves behind (the title, addresses, the history, storage, logs)
// as one text, for a test to look for what must not be there.
export const leftBehind = (...places: unknown[]): string =>
  JSON.stringify(places, function (this: object, name, value: unknown) {
    return name === "key" && isOfRouter(this) ? undefined : value;
  });

// Every key that the router makes from here on, until the mocks are restored.
export function fixRouterKey(key: string): void {
  // The router takes the first eight digits after the point, in base 36: half a
  // digit more keeps the last one from being rounded down.
  vi.spyOn(Math, "random").mockReturnValue((parseInt(key, 36) + 0.5) / 36 ** key.length);
}
