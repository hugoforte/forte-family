import { useEffect, useState } from "react";
import { useIsLost } from "../design/healthUi";
import { LATE_MS } from "./shoppingChanges";

// Beside something of a Family Meeting that the server does not have yet. A phone learns
// only after a while that its connection is gone. So this says "not sent" as soon as an
// answer takes long.
export function OnItsWay() {
  const [isLate, setIsLate] = useState(false);
  const isLost = useIsLost();
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), LATE_MS);
    return () => clearTimeout(timer);
  }, []);
  return <span className="meta subline">{isLate || isLost ? "Not sent yet" : "Saving…"}</span>;
}
