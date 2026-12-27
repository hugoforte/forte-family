import { useEffect, useRef, useState, type ReactNode } from "react";
import { userMessage } from "../lib/errors";

// A choice the backend keeps. What is picked shows at once, with word that it
// is being saved, and goes back to what is saved when the backend refuses it.
// Offline the change waits: Convex sends it once the device is online again.
// The word that it is saved stays only while it is so: another device, or the
// other Parent, may change it while this page is open.
export function useSavedChoice<T>(saved: T, save: (value: T) => Promise<unknown>, what: string, done: (value: T) => string) {
  const [pick, setPick] = useState<{ value: T } | null>(null);
  const [message, setMessage] = useState<ReactNode>(null);
  const [kept, setKept] = useState<{ value: T } | null>(null);
  const newest = useRef(0);

  useEffect(() => {
    if (!pick) return;
    const timer = setTimeout(
      () => setMessage(<p role="status" className="form-msg">Not saved yet. Is this device online? It is saved when it is, if ForteFamily stays open.</p>),
      4000,
    );
    return () => clearTimeout(timer);
  }, [pick]);

  async function choose(value: T) {
    const turn = ++newest.current;
    setPick({ value });
    setMessage(<p role="status" className="form-msg">Saving…</p>);
    let refused: ReactNode = null;
    try {
      await save(value);
    } catch (err) {
      refused = <p role="alert" className="form-msg alert-msg">{`${what} was not saved. ${userMessage(err)}`}</p>;
    }
    // A later pick has its own answer coming.
    if (turn !== newest.current) return;
    setPick(null);
    setMessage(refused);
    setKept(refused ? null : { value });
  }

  const word = kept && kept.value === saved ? <p role="status" className="form-msg status-msg">{done(saved)}</p> : null;
  return { value: pick ? pick.value : saved, choose, message: message ?? word };
}
