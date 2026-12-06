"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isAdminRole, roleLabel } from "@/lib/roles";
import { ActionBell } from "./ActionBell";
import { BackToTop } from "./BackToTop";
import { BrandMark } from "./BrandMark";
import {
  IconChevronDown,
  IconKey,
  IconLogout,
  IconMessage,
  IconShield,
  IconStamp,
} from "./Icons";

type Props = {
  username: string;
  role: string;
  roleName?: string;
  canEnterAdmin?: boolean;
  children: React.ReactNode;
  projectSwitcher?: React.ReactNode;
};

export function AppShell({
  username,
  role,
  roleName,
  canEnterAdmin,
  children,
  projectSwitcher,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const initial = username.slice(0, 1).toUpperCase();
  const shownRole = roleName || roleLabel(role);
  const label = role === "user" ? username : `${username} · ${shownRole}`;
  const showAdmin = canEnterAdmin ?? isAdminRole(role);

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

  async function logout() {
    setOpen(false);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="bb-shell">
      <header className="bb-topbar">
        <Link href="/projects" className="bb-brand">
          <BrandMark />
          Bugboard
        </Link>
        <div className="bb-top-switch">{projectSwitcher}</div>
        <nav className="bb-top-nav">
          {showAdmin ? (
            <Link href="/admin" className="bb-btn bb-btn-ghost">
              <IconShield size={15} />
              管理后台
            </Link>
          ) : null}
          <div className="bb-user-menu" ref={rootRef}>
            <button
              ref={triggerRef}
              type="button"
              className={`bb-user-chip${open ? " is-open" : ""}`}
              title={label}
              aria-haspopup="true"
              aria-expanded={open}
              aria-controls={menuId}
              onClick={() => setOpen((value) => !value)}
            >
              <span className="bb-user-avatar" aria-hidden>
                {initial}
              </span>
              <span className="bb-user-name">{label}</span>
              <IconChevronDown size={14} className="bb-user-chevron" />
            </button>
            {open ? (
              <div id={menuId} className="bb-user-menu-panel">
                <Link
                  href="/help"
                  className={`bb-user-menu-item${pathname === "/help" ? " is-active" : ""}`}
                  onClick={() => setOpen(false)}
                >
                  <IconMessage size={15} />
                  产品手册
                </Link>
                <Link
                  href="/changelog"
                  className={`bb-user-menu-item${pathname === "/changelog" ? " is-active" : ""}`}
                  onClick={() => setOpen(false)}
                >
                  <IconStamp size={15} />
                  版本与更新日志
                </Link>
                <div className="bb-user-menu-sep" role="separator" />
                <Link
                  href="/account"
                  className={`bb-user-menu-item${pathname === "/account" ? " is-active" : ""}`}
                  onClick={() => setOpen(false)}
                >
                  <IconKey size={15} />
                  修改密码
                </Link>
                <div className="bb-user-menu-sep" role="separator" />
                <button type="button" className="bb-user-menu-item" onClick={logout}>
                  <IconLogout size={15} />
                  退出
                </button>
              </div>
            ) : null}
          </div>
          <ActionBell />
        </nav>
      </header>
      <main className="bb-main">{children}</main>
      <BackToTop />
    </div>
  );
}
