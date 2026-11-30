"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Prose } from "@/components/Prose";
import { SectionTitle } from "@/components/SectionTitle";

export function HandbookSection({
  projectId,
  title,
  icon,
  field,
  value,
  canEdit,
}: {
  projectId: number;
  title: string;
  icon: ReactNode;
  field: "usage" | "boundaries" | "release_notes";
  value: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function start() {
    setText(value);
    setError("");
    setEditing(true);
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/projects/${projectId}/handbook`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [field]: text }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "保存失败");
        return;
      }
      setEditing(false);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="bb-card bb-section-card">
      <div className="bb-section-head">
        <SectionTitle icon={icon}>{title}</SectionTitle>
        {canEdit && !editing ? (
          <button type="button" className="bb-btn bb-btn-ghost" onClick={start}>
            编辑
          </button>
        ) : null}
      </div>
      {editing ? (
        <>
          <textarea
            className="bb-textarea"
            value={text}
            aria-label={title}
            onChange={(event) => setText(event.target.value)}
          />
          {error ? <p className="bb-error">{error}</p> : null}
          <div className="bb-ask-actions">
            <button type="button" className="bb-btn" disabled={saving} onClick={save}>
              {saving ? "保存中" : "保存"}
            </button>
            <button
              type="button"
              className="bb-btn bb-btn-ghost"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              取消
            </button>
          </div>
        </>
      ) : (
        <Prose text={value} empty="还没有写。" />
      )}
    </section>
  );
}
