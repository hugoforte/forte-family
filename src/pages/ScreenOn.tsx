import { useState } from "react";
import { canKeepScreenOn, useScreenOn } from "../lib/wakeLock";

// For a page that is read with full hands, in a shop or beside the stove. Nothing
// where the browser cannot do it.
export function ScreenOn() {
  const [wants, setWants] = useState(false);
  const isOn = useScreenOn(wants);
  if (!canKeepScreenOn()) return null;
  return (
    <label className="check">
      <input type="checkbox" checked={wants} onChange={(e) => setWants(e.target.checked)} />
      <span>Keep the screen on</span>
      {wants && !isOn && <span className="meta">This device does not keep it on now.</span>}
    </label>
  );
}
