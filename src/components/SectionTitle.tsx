import type { ReactNode } from "react";

export function SectionTitle({
  as: Tag = "h2",
  icon,
  size = "sm",
  id,
  className,
  children,
}: {
  as?: "h1" | "h2" | "h3";
  icon: ReactNode;
  size?: "md" | "sm";
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag id={id} className={["bb-title-with-icon", className].filter(Boolean).join(" ")}>
      <span className={size === "md" ? "bb-title-icon" : "bb-title-icon is-sm"} aria-hidden>
        {icon}
      </span>
      <span className="bb-title-text">{children}</span>
    </Tag>
  );
}
