"use client";

import { FormEvent, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { IconPlus, IconShield } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { PERMISSIONS, PERMISSION_GROUPS } from "@/lib/permission-catalog";

export type RoleRow = {
  id: string;
  name: string;
  system: boolean;
  permissions: string[];
  userCount: number;
};

function samePerms(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const have = new Set(a);
  return b.every((id) => have.has(id));
}

export function RolesAdmin({
  roles,
  grantable,
}: {
  roles: RoleRow[];
  grantable: string[];
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(roles[0]?.id ?? "user");
  const [draftName, setDraftName] = useState(roles[0]?.name ?? "");
  const [draftPerms, setDraftPerms] = useState<string[]>(roles[0]?.permissions ?? []);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const selected = roles.find((role) => role.id === selectedId) ?? null;
  const grant = new Set(grantable);
  const blocked =
    !!selected && !selected.system && selected.permissions.some((id) => !grant.has(id));
  const editable = !!selected && !selected.system && !blocked;
  const dirty =
    !!selected &&
    editable &&
    (draftName.trim() !== selected.name || !samePerms(draftPerms, selected.permissions));

  const [draftFor, setDraftFor] = useState(selected?.id ?? "");
  if (selected && draftFor !== selected.id) {
    setDraftFor(selected.id);
    setDraftName(selected.name);
    setDraftPerms(selected.permissions);
    setError("");
  }

  function choose(id: string) {
    if (id === selectedId) return;
    if (dirty && !window.confirm("有未保存的修改，确定离开？")) return;
    setSelectedId(id);
  }

  function toggle(id: string) {
    setDraftPerms((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  async function save() {
    if (!selected || !dirty) return;
    setSaving(true);
    setError("");
    const res = await fetch(`/api/roles/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: draftName.trim(), permissions: draftPerms }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "保存失败");
      return;
    }
    router.refresh();
  }

  async function remove() {
    if (!selected || selected.system) return;
    if (selected.userCount > 0) return;
    if (!window.confirm(`确定删除角色「${selected.name}」？`)) return;
    setDeleting(true);
    setError("");
    const res = await fetch(`/api/roles/${selected.id}`, { method: "DELETE" });
    const data = await res.json();
    setDeleting(false);
    if (!res.ok) {
      setError(data.error || "删除失败");
      return;
    }
    setSelectedId(roles.find((role) => role.id !== selected.id)?.id ?? "user");
    router.refresh();
  }

  return (
    <div className="bb-role-desk">
      <div className="bb-role-list">
        <ul>
          {roles.map((role) => (
            <li key={role.id}>
              <button
                type="button"
                className="bb-role-item"
                aria-current={role.id === selected?.id ? "true" : undefined}
                onClick={() => choose(role.id)}
              >
                <span className="bb-role-item-name">{role.name}</span>
                {role.system ? <span className="bb-role-mark">系统</span> : null}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="bb-btn bb-btn-secondary bb-role-new" onClick={() => setCreating(true)}>
          <IconPlus size={14} />
          新建角色
        </button>
      </div>

      {selected ? (
        <div className="bb-role-detail">
          <div className="bb-role-detail-head">
            <div>
              {editable ? (
                <input
                  className="bb-input bb-role-name"
                  aria-label="角色名称"
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void save();
                    }
                  }}
                  maxLength={24}
                />
              ) : (
                <h2 className="bb-role-heading">{selected.name}</h2>
              )}
              <p className="bb-role-meta">
                {selected.system
                  ? "系统角色，权限固定，不能修改。"
                  : blocked
                    ? "这个角色包含超出你权限的项，不能修改。"
                    : selected.userCount > 0
                      ? `${selected.userCount} 个账号在用`
                      : "还没有账号使用"}
              </p>
            </div>
            {dirty ? (
              <button type="button" className="bb-btn" onClick={() => void save()} disabled={saving}>
                {saving ? "保存中…" : "保存"}
              </button>
            ) : null}
          </div>

          {error ? <p className="bb-error">{error}</p> : null}

          {editable && draftPerms.length === 0 ? (
            <p className="bb-role-empty">一个权限都没有。这个角色登进去，只能看自己参与的项目。</p>
          ) : null}

          {PERMISSION_GROUPS.map((group) => (
            <section key={group} className="bb-perm-group" aria-labelledby={`perm-group-${group}`}>
              <h3 id={`perm-group-${group}`}>{group}</h3>
              {group === "报障" ? (
                <p className="bb-role-meta">项目里的管理员，没勾选也能做接单、标不属实和产品确认。</p>
              ) : null}
              <div className="bb-perm-list">
                {PERMISSIONS.filter((item) => item.group === group).map((item) => {
                  const checked = draftPerms.includes(item.id);
                  const disabled = !editable || !grant.has(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`bb-perm${checked ? " is-on" : ""}${disabled ? " is-locked" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggle(item.id)}
                      />
                      <span>
                        <span className="bb-perm-name">{item.name}</span>
                        <span className="bb-perm-desc">{item.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          ))}

          {editable ? (
            <div className="bb-role-foot">
              <button
                type="button"
                className="bb-btn bb-btn-ghost"
                onClick={() => void remove()}
                disabled={deleting || selected.userCount > 0}
                title={
                  selected.userCount > 0
                    ? "还有账号在用这个角色，先把他们改成别的角色"
                    : "删除角色"
                }
              >
                {deleting ? "删除中…" : "删除角色"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {creating ? (
        <NewRoleDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setSelectedId(id);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function NewRoleDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const titleId = useId();
  const [mounted, setMounted] = useState(false);
  const [name, setName] = useState("");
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

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "创建失败");
      return;
    }
    onCreated(data.role.id);
  }

  if (!mounted) return null;

  return createPortal(
    <div className="bb-modal" role="presentation">
      <button
        type="button"
        className="bb-modal-backdrop"
        aria-label="关闭新建角色"
        onClick={() => (loading ? undefined : onClose())}
      />
      <div className="bb-modal-card is-compact" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="bb-sheet-head">
          <SectionTitle id={titleId} size="md" icon={<IconShield size={22} />}>
            新建角色
          </SectionTitle>
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onClose} disabled={loading}>
            关闭
          </button>
        </div>
        <form className="bb-sheet-body" onSubmit={onSubmit}>
          <div className="bb-field">
            <label className="bb-label" htmlFor="bb-role-new-name">
              角色名称
            </label>
            <input
              id="bb-role-new-name"
              className="bb-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={24}
              required
              autoFocus
              placeholder="例如：产品经理"
            />
          </div>
          <p className="bb-role-meta">创建后在右侧逐条勾选权限，再保存。</p>
          {error ? <p className="bb-error">{error}</p> : null}
          <div className="bb-sheet-foot">
            <button className="bb-btn bb-btn-ghost" type="button" onClick={onClose} disabled={loading}>
              取消
            </button>
            <button className="bb-btn" type="submit" disabled={loading}>
              {loading ? "创建中…" : "创建"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
