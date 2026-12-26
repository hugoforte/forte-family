import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { backupWarning } from "../lib/backup";
import { ShowNothingOnError, useNow } from "./notices";

function Warning() {
  const warning = backupWarning(useQuery(api.backups.status, {}), useNow());
  if (!warning) return null;
  return (
    <p role="alert" className="notice">
      {warning.since === null
        ? "No Backup of the Family's data has been recorded yet."
        : `The newest Backup of the Family's data is from ${new Date(warning.since).toLocaleString()}: the nightly Backups have stopped.`}{" "}
      Tell whoever looks after the Family's Backups.
    </p>
  );
}

// Shown to Parents on every page while the nightly Backups have stopped.
export function BackupWarning() {
  return (
    <ShowNothingOnError what="Backup warning">
      <Warning />
    </ShowNothingOnError>
  );
}
