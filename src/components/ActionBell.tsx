"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { PriorityMark } from "@/components/PriorityMark";
import { StatusBadge } from "@/components/StatusBadge";
import { IconBell } from "@/components/Icons";
import {
  ACTION_INBOX_REFRESH_EVENT,
} from "@/lib/action-inbox-refresh";
import { bugDetailHref } from "@/lib/bug-return";
import type { Inbox, InboxItem } from "@/lib/services";

type FlatItem = InboxItem & { projectName: string; projectId: number };

function flattenInbox(inbox: Inbox): FlatItem[] {
  return inbox.groups.flatMap((group) =>
    group.items.map((item) => ({ ...item, projectName: group.projectName, projectId: group.projectId }))
  );
}

export function ActionBell() {
  const pathname = usePathname();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [inbox, setInbox] = useState<Inbox | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/me/action-inbox", { cache: "no-store" });
      if (!res.ok) {
        setInbox({ total: 0, groups: [] });
        return;
      }
      const data = (await res.json()) as Inbox;
      setInbox(data);
    } catch {
      setInbox({ total: 0, groups: [] });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, pathname]);

  useEffect(() => {
    function onRefresh() {
      void load();
    }
    function onVisible() {
      if (document.visibilityState === "visible") void load();
    }
    window.addEventListener(ACTION_INBOX_REFRESH_EVENT, onRefresh);
    window.addEventListener("focus", onRefresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(ACTION_INBOX_REFRESH_EVENT, onRefresh);
      window.removeEventListener("focus", onRefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggleOpen() {
    setOpen((value) => {
      const next = !value;
      if (next) void load();
      return next;
    });
  }

  const total = inbox?.total ?? 0;
  const items = inbox ? flattenInbox(inbox) : [];
  const badge = total > 99 ? "99+" : total > 0 ? String(total) : null;
  const label =
    total > 0 ? `要我动手 ${total} 条，不含待发布` : "现在没有需要你动手的报障";

  return (
    <div className="bb-action-bell" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`bb-action-bell-btn${open ? " is-open" : ""}`}
        title={label}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={toggleOpen}
      >
        <IconBell size={16} />
        {badge ? <span className="bb-action-bell-badge">{badge}</span> : null}
      </button>
      {open ? (
        <div id={menuId} className="bb-action-bell-panel" role="menu">
          <div className="bb-action-bell-head">
            <span className="bb-action-bell-title">要我动手，不含待发布</span>
            <span className="bb-action-bell-count">{total}</span>
          </div>
          {items.length === 0 ? (
            <p className="bb-action-bell-empty">现在没有需要你动手的报障</p>
          ) : (
            <ul className="bb-action-bell-list">
              {items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={
                      item.draftId
                        ? `/projects/${item.projectId}/work?draft=${item.draftId}`
                        : bugDetailHref(item.id, "inbox")
                    }
                    className="bb-action-bell-row"
                    role="menuitem"
                    prefetch={false}
                    onClick={() => setOpen(false)}
                  >
                    <span className="bb-action-bell-project">{item.projectName}</span>
                    <span className="bb-action-bell-main">
                      <PriorityMark priority={item.priority} />
                      <span className="bb-action-bell-id">{item.publicId}</span>
                      <span className="bb-action-bell-item-title">{item.title}</span>
                    </span>
                    <span className="bb-action-bell-meta">
                      {item.draftId ? <span className="bb-badge">草稿</span> : <StatusBadge status={item.status} />}
                      <span className="bb-action-bell-hint">{item.hint}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="bb-action-bell-foot">
            <Link href="/projects" className="bb-action-bell-all" onClick={() => setOpen(false)}>
              打开项目列表
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
