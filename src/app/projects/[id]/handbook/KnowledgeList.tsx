"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { IconBook, IconPlus } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { githubBlobBase } from "@/lib/ask-core";
import {
  KNOWLEDGE_CATEGORIES,
  KNOWLEDGE_CATEGORY_LABEL,
  USER_KNOWLEDGE_CATEGORIES,
  knowledgeSourceHref,
  type KnowledgeCategory,
  type ProjectKnowledge,
} from "@/lib/project-knowledge-shared";

type Draft = {
  category: KnowledgeCategory;
  title: string;
  body: string;
};

function emptyDraft(): Draft {
  return { category: "concept", title: "", body: "" };
}

function draftFrom(item: ProjectKnowledge): Draft {
  return {
    category: item.category,
    title: item.title,
    body: item.body,
  };
}

export function KnowledgeList({
  projectId,
  items,
  canEdit,
  githubUrl = "",
  branch = "",
  canOpenAsk = false,
  onChanged,
}: {
  projectId: number;
  items: ProjectKnowledge[];
  canEdit: boolean;
  githubUrl?: string;
  branch?: string;
  canOpenAsk?: boolean;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [category, setCategory] = useState<"" | KnowledgeCategory>("");
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function changed() {
    if (onChanged) onChanged();
    else router.refresh();
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) || item.body.toLowerCase().includes(q)
      );
    });
  }, [items, category, query]);

  function startCreate() {
    setDraft(emptyDraft());
    setError("");
    setEditingId("new");
  }

  function startEdit(item: ProjectKnowledge) {
    setDraft(draftFrom(item));
    setError("");
    setEditingId(item.id);
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const payload = {
        category: draft.category,
        title: draft.title,
        body: draft.body,
      };
      const res = await fetch(
        editingId === "new"
          ? `/api/projects/${projectId}/knowledge`
          : `/api/projects/${projectId}/knowledge/${editingId}`,
        {
          method: editingId === "new" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "保存失败");
        return;
      }
      setEditingId(null);
      setError("");
      changed();
    } finally {
      setSaving(false);
    }
  }

  async function remove(knowledgeId: number) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/projects/${projectId}/knowledge/${knowledgeId}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "删除失败");
        return;
      }
      changed();
    } finally {
      setSaving(false);
    }
  }

  const blobBase = githubBlobBase(githubUrl, branch);

  const editCategories = useMemo(() => {
    // 编辑历史条目时保留 history 选项；新建或其他分类只能选五类。
    if (editingId !== "new" && editingId !== null) {
      const editing = items.find((item) => item.id === editingId);
      if (editing?.category === "history") return KNOWLEDGE_CATEGORIES;
    }
    return USER_KNOWLEDGE_CATEGORIES;
  }, [editingId, items]);

  return (
    <section className="bb-card bb-section-card" id="knowledge">
      <div className="bb-section-head">
        <SectionTitle icon={<IconBook size={16} />}>知识条目</SectionTitle>
        {canEdit ? (
          <button type="button" className="bb-btn bb-btn-ghost" onClick={startCreate}>
            <IconPlus size={15} />
            新增知识
          </button>
        ) : null}
      </div>

      <div className="bb-knowledge-toolbar">
        <select
          className="bb-select"
          aria-label="按分类筛选"
          value={category}
          onChange={(event) => setCategory(event.target.value as "" | KnowledgeCategory)}
        >
          <option value="">全部分类</option>
          {KNOWLEDGE_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {KNOWLEDGE_CATEGORY_LABEL[value]}
            </option>
          ))}
        </select>
        <input
          className="bb-input"
          aria-label="搜索知识条目"
          placeholder="搜索标题或正文"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {editingId === "new" ? (
        <KnowledgeForm
          title="新增知识"
          draft={draft}
          categories={editCategories}
          error={error}
          saving={saving}
          onChange={(next) => setDraft(next)}
          onSave={save}
          onCancel={() => {
            setEditingId(null);
            setError("");
          }}
        />
      ) : null}

      {error && editingId === null ? <p className="bb-error">{error}</p> : null}

      {filtered.length === 0 && editingId !== "new" ? (
        <p className="bb-muted">
          {items.length === 0
            ? "还没有知识条目。可以在问答回答下点「存为知识」，或在这里手写新增。"
            : "没有符合条件的知识条目。"}
        </p>
      ) : (
        <ul className="bb-doc-list bb-knowledge-list">
          {filtered.map((item) =>
            editingId === item.id ? (
              <li key={item.id}>
                <KnowledgeForm
                  title="编辑知识"
                  draft={draft}
                  categories={editCategories}
                  error={error}
                  saving={saving}
                  onChange={(next) => setDraft(next)}
                  onSave={save}
                  onCancel={() => {
                    setEditingId(null);
                    setError("");
                  }}
                />
              </li>
            ) : (
              <li key={item.id} id={`knowledge-${item.id}`} className="bb-knowledge-item">
                <div className="bb-knowledge-head">
                  <h3>
                    <span className="bb-badge">
                      {KNOWLEDGE_CATEGORY_LABEL[item.category]}
                    </span>{" "}
                    {item.title}
                  </h3>
                  <span className="bb-muted">
                    {(() => {
                      const href = knowledgeSourceHref(item, { canOpenAsk });
                      const label = item.source_label || "手写";
                      return href ? (
                        <Link className="bb-ask-link" href={href} prefetch={false}>
                          {label}
                        </Link>
                      ) : (
                        label
                      );
                    })()}
                  </span>
                </div>
                {item.body ? <p className="bb-knowledge-body">{item.body}</p> : null}
                {item.file_refs.length > 0 ? (
                  <p className="bb-muted bb-knowledge-refs">
                    {item.file_refs.map((ref, index) => (
                      <span key={ref}>
                        {index > 0 ? " · " : null}
                        {blobBase ? (
                          <a
                            className="bb-ask-link"
                            href={`${blobBase}/${ref}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {ref}
                          </a>
                        ) : (
                          ref
                        )}
                      </span>
                    ))}
                  </p>
                ) : null}
                {canEdit ? (
                  <div className="bb-ask-actions">
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      disabled={saving}
                      onClick={() => startEdit(item)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      disabled={saving}
                      onClick={() => remove(item.id)}
                    >
                      删除
                    </button>
                  </div>
                ) : null}
              </li>
            )
          )}
        </ul>
      )}
    </section>
  );
}

function KnowledgeForm({
  title,
  draft,
  categories,
  error,
  saving,
  onChange,
  onSave,
  onCancel,
}: {
  title: string;
  draft: Draft;
  categories: KnowledgeCategory[];
  error: string;
  saving: boolean;
  onChange: (next: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="bb-knowledge-form">
      <h3>{title}</h3>
      <div className="bb-knowledge-form-fields">
        <label className="bb-label" htmlFor="knowledge-category">
          分类
        </label>
        <select
          id="knowledge-category"
          className="bb-select"
          value={draft.category}
          onChange={(event) =>
            onChange({ ...draft, category: event.target.value as KnowledgeCategory })
          }
        >
          {categories.map((value) => (
            <option key={value} value={value}>
              {KNOWLEDGE_CATEGORY_LABEL[value]}
            </option>
          ))}
        </select>
        <label className="bb-label" htmlFor="knowledge-title">
          标题
        </label>
        <input
          id="knowledge-title"
          className="bb-input"
          value={draft.title}
          maxLength={120}
          onChange={(event) => onChange({ ...draft, title: event.target.value })}
        />
        <label className="bb-label" htmlFor="knowledge-body">
          正文（Markdown，最多 4000 字）
        </label>
        <textarea
          id="knowledge-body"
          className="bb-textarea"
          rows={6}
          value={draft.body}
          onChange={(event) => onChange({ ...draft, body: event.target.value })}
        />
      </div>
      {error ? <p className="bb-error">{error}</p> : null}
      <div className="bb-ask-actions">
        <button type="button" className="bb-btn" disabled={saving} onClick={onSave}>
          {saving ? "保存中" : "保存"}
        </button>
        <button
          type="button"
          className="bb-btn bb-btn-ghost"
          disabled={saving}
          onClick={onCancel}
        >
          取消
        </button>
      </div>
    </div>
  );
}
