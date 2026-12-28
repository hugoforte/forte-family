import type { ConvexReactClient } from "convex/react";
import { endPage, isMemberGone } from "./signedOut";

// How long after a question of the browser a change waits.
export const HEAR_MS = 100;

// The Convex client of a page, which makes no change once the page's Member is
// gone from the device. The page hides itself when it hears of that, but it hears
// nothing while a question of the browser is open (window.confirm), and whoever is
// next may be the one who says yes: that would go out in the name of the Member
// before them. Right after the answer the page still knows nothing: Chromium gives
// it the storage as it was, until the events that waited are through. So a change
// that comes then waits for them.
export function ofThisPage(client: ConvexReactClient): ConvexReactClient {
  let hearing: Promise<void> | null = null;
  const ask = window.confirm;
  window.confirm = (question) => {
    const isYes = ask.call(window, question);
    const mine = new Promise<void>((resolve) => setTimeout(resolve, HEAR_MS)).then(() => {
      if (hearing === mine) hearing = null;
    });
    hearing = mine;
    return isYes;
  };

  const unlessGone = <Call extends (...args: never[]) => Promise<unknown>>(call: Call) => {
    const make = (args: never[]) => {
      if (!isMemberGone()) return call.apply(client, args);
      endPage();
      return Promise.reject(new Error("The Member of this page signed out on this device"));
    };
    return ((...args: never[]) => (hearing ? hearing.then(() => make(args)) : make(args))) as Call;
  };
  client.mutation = unlessGone(client.mutation);
  client.action = unlessGone(client.action);
  return client;
}
