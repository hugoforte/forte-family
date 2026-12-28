import { useEffect, useState } from "react";

// Whether this browser can keep the screen on: not every one can, and none does
// without https.
export const canKeepScreenOn = (): boolean => "wakeLock" in navigator;

// Keeps the screen on while `wanted`. The browser lets go of it whenever the page is
// out of sight, so it is asked for again each time the page is back. False while the
// device does not: a low battery is a reason for it to refuse.
export function useScreenOn(wanted: boolean): boolean {
  const [isOn, setIsOn] = useState(false);
  useEffect(() => {
    if (!wanted || !canKeepScreenOn()) return;
    let lock: WakeLockSentinel | null = null;
    let isWanted = true;
    let isAsking = false;
    const ask = async () => {
      if (isAsking || lock || document.visibilityState !== "visible") return;
      isAsking = true;
      try {
        const got = await navigator.wakeLock.request("screen");
        if (!isWanted) return void got.release();
        lock = got;
        setIsOn(true);
        got.addEventListener("release", () => {
          lock = null;
          if (isWanted) setIsOn(false);
        });
      } catch {
        // The device says no. It is asked again when the page comes back.
      } finally {
        isAsking = false;
      }
    };
    const onShown = () => void ask();
    void ask();
    document.addEventListener("visibilitychange", onShown);
    return () => {
      isWanted = false;
      document.removeEventListener("visibilitychange", onShown);
      void lock?.release();
      setIsOn(false);
    };
  }, [wanted]);
  return isOn;
}
