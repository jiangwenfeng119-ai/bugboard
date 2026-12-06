"use client";

import { FormEvent, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { IconMinus, IconUsers } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";

type User = {
  id: number;
  username: string;
  email: string;
  role: string;
  active: number;
  created_at: string;
};

export function UsersAdmin({
  users,
  currentUserId,
  roleChoices,
  roleNames,
  assignableIds,
}: {
  users: User[];
  currentUserId: number;
  roleChoices: { id: string; name: string }[];
  roleNames: Record<string, string>;
  assignableIds: string[];
}) {
  const router = useRouter();
  const defaultRole = roleChoices.some((choice) => choice.id === "user")
    ? "user"
    : roleChoices[0]?.id ?? "user";
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState(defaultRole);
  const [editing, setEditing] = useState<User | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function resetForm() {
    setUsername("");
    setEmail("");
    setPassword("");
    setRole(defaultRole);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, email, password, role }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "创建失败");
      return;
    }
    resetForm();
    router.refresh();
  }

  async function toggleActive(id: number, active: boolean) {
    const res = await fetch(`/api/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "更新失败");
      return;
    }
    router.refresh();
  }

  async function onDelete(u: User) {
    if (!window.confirm(`确定删除用户「${u.username}」？此操作不可恢复。`)) {
      return;
    }
    const res = await fetch(`/api/users/${u.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "删除失败");
      return;
    }
    if (editing?.id === u.id) setEditing(null);
    router.refresh();
  }

  return (
    <div>
      <form className="bb-inline-form" onSubmit={onSubmit}>
        <input
          className="bb-input"
          placeholder="用户名"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
        <input
          className="bb-input"
          type="email"
          placeholder="邮箱（可选）"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
        />
        <input
          className="bb-input"
          type="password"
          placeholder="密码"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={6}
          required
        />
        <select
          className="bb-select"
          style={{ width: "auto" }}
          aria-label="角色"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          {roleChoices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
        <button className="bb-btn" type="submit" disabled={loading}>
          创建
        </button>
      </form>
      {error ? <p className="bb-error">{error}</p> : null}
      <div className="bb-table-wrap">
      <table className="bb-table bb-user-table">
        <thead>
          <tr>
            <th>用户名</th>
            <th>邮箱</th>
            <th>角色</th>
            <th>状态</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const locked = !assignableIds.includes(u.role);
            const lockedTitle =
              u.role === "superadmin"
                ? "只有超级管理员可以修改超级管理员"
                : "这个角色超出你的权限";
            return (
            <tr key={u.id}>
              <td>{u.username}</td>
              <td>{u.email || "—"}</td>
              <td>{roleNames[u.role] || u.role}</td>
              <td>{u.active ? "启用" : "禁用"}</td>
              <td>
                <div className="bb-cell-actions">
                <button
                  type="button"
                  className="bb-btn bb-btn-secondary"
                  onClick={() => setEditing(u)}
                  disabled={locked}
                  aria-label={`编辑 ${u.username}`}
                  title={locked ? lockedTitle : undefined}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="bb-btn bb-btn-secondary"
                  onClick={() => toggleActive(u.id, !u.active)}
                  disabled={locked}
                  aria-label={`${u.active ? "禁用" : "启用"} ${u.username}`}
                  title={locked ? lockedTitle : undefined}
                >
                  {u.active ? "禁用" : "启用"}
                </button>
                <button
                  type="button"
                  className="bb-quiet-remove"
                  onClick={() => onDelete(u)}
                  disabled={locked || u.id === currentUserId}
                  aria-label={
                    locked
                      ? lockedTitle
                      : u.id === currentUserId
                        ? "不能删除当前登录账号"
                        : `删除用户 ${u.username}`
                  }
                  title={
                    locked
                      ? lockedTitle
                      : u.id === currentUserId
                        ? "不能删除当前登录账号"
                        : "删除用户"
                  }
                >
                  <IconMinus size={11} />
                </button>
                </div>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {editing ? (
        <UserEditDialog
          user={editing}
          roleChoices={roleChoices}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function UserEditDialog({
  user,
  roleChoices,
  onClose,
  onSaved,
}: {
  user: User;
  roleChoices: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleId = useId();
  const [mounted, setMounted] = useState(false);
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email || "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState(user.role);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    document.body.classList.add("bb-modal-open");
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loading) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("bb-modal-open");
      window.removeEventListener("keydown", onKey);
    };
  }, [mounted, loading, onClose]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const body: {
      username: string;
      email: string;
      role: string;
      password?: string;
    } = { username, email, role };
    if (password) body.password = password;
    const res = await fetch(`/api/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "更新失败");
      return;
    }
    onSaved();
  }

  if (!mounted) return null;

  return createPortal(
    <div className="bb-modal" role="presentation">
      <button type="button" className="bb-modal-backdrop" aria-label="关闭编辑" onClick={() => (loading ? undefined : onClose())} />
      <div className="bb-modal-card is-compact" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="bb-sheet-head">
          <SectionTitle id={titleId} size="md" icon={<IconUsers size={22} />}>
            编辑用户
          </SectionTitle>
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onClose} disabled={loading}>
            关闭
          </button>
        </div>
        <form className="bb-sheet-body" onSubmit={onSubmit}>
          <div className="bb-field">
            <label className="bb-label" htmlFor="bb-user-edit-name">
              用户名
            </label>
            <input
              id="bb-user-edit-name"
              className="bb-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="bb-field">
            <label className="bb-label" htmlFor="bb-user-edit-email">
              邮箱
            </label>
            <input
              id="bb-user-edit-email"
              className="bb-input"
              type="email"
              placeholder="可选，留空表示不通知"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="bb-field">
            <label className="bb-label" htmlFor="bb-user-edit-password">
              新密码
            </label>
            <input
              id="bb-user-edit-password"
              className="bb-input"
              type="password"
              placeholder="留空不改"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
          </div>
          <div className="bb-field">
            <label className="bb-label" htmlFor="bb-user-edit-role">
              角色
            </label>
            <select
              id="bb-user-edit-role"
              className="bb-select"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              {(roleChoices.some((choice) => choice.id === role)
                ? roleChoices
                : [{ id: role, name: role }, ...roleChoices]
              ).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </select>
          </div>
          {error ? <p className="bb-error">{error}</p> : null}
          <div className="bb-sheet-foot">
            <button className="bb-btn bb-btn-ghost" type="button" onClick={onClose} disabled={loading}>
              取消
            </button>
            <button className="bb-btn" type="submit" disabled={loading}>
              {loading ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
