import { Component, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { backupWarning } from "../lib/backup";

// The time, read again every minute and whenever the tab comes back into
// view, so a tab left open for days shows the warning once the newest Backup
// grows stale.
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

function Warning() {
  const warning = backupWarning(useQuery(api.backups.status, {}), useNow());
  if (!warning) return null;
  return (
    <p role="alert" className="mx-4 mb-2 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">
      {warning.since === null
        ? "No Backup of the Family's data has been recorded yet."
        : `The newest Backup of the Family's data is from ${new Date(warning.since).toLocaleString()}: the nightly Backups have stopped.`}{" "}
      Tell whoever looks after the Family's Backups.
    </p>
  );
}

// A warning that cannot load, such as when production's Convex functions are
// older than this page, shows nothing rather than taking every page down.
class ShowNothingOnError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("The Backup warning could not load:", error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

// Shown to Parents on every page while the nightly Backups have stopped.
export function BackupWarning() {
  return (
    <ShowNothingOnError>
      <Warning />
    </ShowNothingOnError>
  );
}
