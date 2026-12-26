import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

// Says that a list has nothing in it, beside the icon of what it is a list of.
export function Empty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <p className="empty">
      <span className="empty-icon">
        <Icon name={icon} />
      </span>
      <span>{children}</span>
    </p>
  );
}
