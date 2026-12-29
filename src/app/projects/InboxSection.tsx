import Link from "next/link";
import { PriorityMark } from "@/components/PriorityMark";
import { SectionTitle } from "@/components/SectionTitle";
import { StatusBadge } from "@/components/StatusBadge";
import { bugDetailHref, type BugReturnSource } from "@/lib/bug-return";
import type { Inbox } from "@/lib/services";
import { waitedDays } from "@/lib/work-board";
import type { ReactNode } from "react";

export function InboxSection({
  inbox,
  title = "待我处理",
  icon,
  headingId = "bb-inbox-title",
  empty = "现在没有需要你处理的报障",
  hideWhenEmpty = false,
  returnSource = "inbox",
  openProjectId = null,
}: {
  inbox: Inbox;
  title?: string;
  icon: ReactNode;
  headingId?: string;
  empty?: string;
  hideWhenEmpty?: boolean;
  /** 待我处理带回清单；我提交的不传。 */
  returnSource?: BugReturnSource | null;
  /** Keep this project group expanded after returning from a bug. */
  openProjectId?: number | null;
}) {
  if (inbox.total === 0) {
    if (hideWhenEmpty) return null;
    return (
      <section className="bb-inbox" aria-labelledby={headingId}>
        <div className="bb-inbox-head">
          <SectionTitle id={headingId} icon={icon}>
            {title}
          </SectionTitle>
        </div>
        <p className="bb-inbox-empty">{empty}</p>
      </section>
    );
  }

  return (
    <section className="bb-inbox" aria-labelledby={headingId}>
      <div className="bb-inbox-head">
        <SectionTitle id={headingId} icon={icon}>
          {title}
        </SectionTitle>
        <span className="bb-inbox-total">{inbox.total}</span>
      </div>
      {inbox.groups.map((group) => (
        <details
          key={`${group.projectId}:${openProjectId === group.projectId ? "open" : "idle"}`}
          className="bb-inbox-group"
          {...(openProjectId === group.projectId ? { open: true } : {})}
        >
          <summary className="bb-inbox-summary">
            <span className="bb-inbox-chevron" aria-hidden />
            <span className="bb-inbox-project">{group.projectName}</span>
            <span className="bb-inbox-count">
              {group.counts.map((count) => `${count.label} ${count.count}`).join(" · ")}
            </span>
          </summary>
          <ul className="bb-inbox-list">
            {group.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={
                    item.draftId
                      ? `/projects/${group.projectId}/work?draft=${item.draftId}`
                      : bugDetailHref(item.id, returnSource, group.projectId)
                  }
                  className="bb-inbox-row"
                  prefetch={false}
                >
                  <PriorityMark priority={item.priority} />
                  <span className="bb-inbox-id">{item.publicId}</span>
                  <span className="bb-inbox-title">{item.title}</span>
                  {item.draftId ? <span className="bb-badge">草稿</span> : <StatusBadge status={item.status} />}
                  <span className="bb-inbox-hint">
                    {item.hint}
                    {waitedDays(item.updatedAt) >= 1 ? ` · 已等 ${waitedDays(item.updatedAt)} 天` : ""}
                  </span>
                  {item.detail ? <span className="bb-inbox-detail">{item.detail}</span> : null}
                </Link>
              </li>
            ))}
            {group.pendingOverflow > 0 ? (
              <li>
                <Link
                  href={`/projects/${group.projectId}/bugs?status=pending`}
                  className="bb-inbox-more"
                >
                  其余 {group.pendingOverflow} 条待处理
                </Link>
              </li>
            ) : null}
          </ul>
        </details>
      ))}
    </section>
  );
}
