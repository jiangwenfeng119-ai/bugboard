"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconFolder, IconPlus } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import {
  ENVIRONMENT_KIND_LABEL,
  type EnvironmentKind,
  type ProjectEnvironment,
} from "@/lib/project-environments-shared";
import { profileField, profileHref, type ProjectProfile } from "@/lib/project-profile";
import { isAskReadableDocument } from "@/lib/document-text-shared";
import type { ProjectDocument } from "@/lib/project-documents";

const KIND_OPTIONS: EnvironmentKind[] = ["dev", "test", "prod", "other"];

type Draft = {
  name: string;
  kind: EnvironmentKind;
  url: string;
  how_to_verify: string;
  notes: string;
  owner: string;
  is_default: boolean;
};

function emptyDraft(): Draft {
  return {
    name: "",
    kind: "test",
    url: "",
    how_to_verify: "",
    notes: "",
    owner: "",
    is_default: false,
  };
}

function draftFrom(env: ProjectEnvironment): Draft {
  return {
    name: env.name,
    kind: env.kind,
    url: env.url,
    how_to_verify: env.how_to_verify,
    notes: env.notes,
    owner: env.owner,
    is_default: env.is_default === 1,
  };
}

export function EnvironmentCards({
  projectId,
  environments,
  profile,
  documents,
  canEdit,
  onChange,
}: {
  projectId: number;
  environments: ProjectEnvironment[];
  profile: ProjectProfile;
  documents: ProjectDocument[];
  canEdit: boolean;
  onChange?: () => void;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function changed() {
    if (onChange) onChange();
    else router.refresh();
  }

  const designUrl = profile.design_url.trim();
  const docsUrl = profile.docs_url.trim();
  const hasDocs =
    Boolean(designUrl || docsUrl || documents.length > 0);
  const designHref = profileHref(designUrl);
  const docsHref = profileHref(docsUrl);

  function startCreate() {
    setDraft(emptyDraft());
    setError("");
    setEditingId("new");
  }

  function startEdit(env: ProjectEnvironment) {
    setDraft(draftFrom(env));
    setError("");
    setEditingId(env.id);
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: draft.name,
        kind: draft.kind,
        url: draft.url,
        how_to_verify: draft.how_to_verify,
        notes: draft.notes,
        owner: draft.owner,
        is_default: draft.is_default,
      };
      const res = await fetch(
        editingId === "new"
          ? `/api/projects/${projectId}/environments`
          : `/api/projects/${projectId}/environments/${editingId}`,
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

  async function remove(envId: number) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/projects/${projectId}/environments/${envId}`, {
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

  async function setDefault(env: ProjectEnvironment) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/projects/${projectId}/environments/${env.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ is_default: true }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "保存失败");
        return;
      }
      changed();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="bb-card bb-section-card">
      <div className="bb-section-head">
        <SectionTitle icon={<IconFolder size={16} />}>环境</SectionTitle>
        {canEdit ? (
          <button type="button" className="bb-btn bb-btn-ghost" onClick={startCreate}>
            <IconPlus size={15} />
            新增环境
          </button>
        ) : null}
      </div>

      {environments.length === 0 && !hasDocs ? (
        <p className="bb-muted">还没有环境卡，也没有设计稿或需求文档。</p>
      ) : null}

      {environments.length > 0 ? (
        <div className="bb-env-cards">
          {environments.map((env) =>
            editingId === env.id ? (
              <EnvironmentForm
                key={env.id}
                title="编辑环境"
                draft={draft}
                error={error}
                saving={saving}
                onChange={setDraft}
                onSave={save}
                onCancel={() => {
                  setEditingId(null);
                  setError("");
                }}
              />
            ) : (
              <article
                key={env.id}
                className={`bb-card bb-env-card${env.is_default === 1 ? " is-default" : ""}`}
              >
                <div className="bb-env-head">
                  <h3>
                    {env.name}
                    <span className="bb-muted"> · {ENVIRONMENT_KIND_LABEL[env.kind]}</span>
                  </h3>
                  {env.is_default === 1 ? <span className="bb-badge">默认验收</span> : null}
                </div>
                {env.url ? (
                  <p>
                    <a className="bb-ask-link" href={env.url} target="_blank" rel="noreferrer">
                      {env.url}
                    </a>
                  </p>
                ) : null}
                {env.how_to_verify ? (
                  <p>
                    <span className="bb-muted">怎么验：</span>
                    {env.how_to_verify}
                  </p>
                ) : null}
                {env.notes ? (
                  <p>
                    <span className="bb-muted">说明：</span>
                    {env.notes}
                  </p>
                ) : null}
                {env.owner ? (
                  <p>
                    <span className="bb-muted">负责人：</span>
                    {env.owner}
                  </p>
                ) : null}
                {canEdit ? (
                  <div className="bb-ask-actions">
                    {env.is_default !== 1 ? (
                      <button
                        type="button"
                        className="bb-btn bb-btn-ghost"
                        disabled={saving}
                        onClick={() => setDefault(env)}
                      >
                        设为默认验收
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      disabled={saving}
                      onClick={() => startEdit(env)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      disabled={saving}
                      onClick={() => remove(env.id)}
                    >
                      删除
                    </button>
                  </div>
                ) : null}
              </article>
            )
          )}
          {editingId === "new" ? (
            <EnvironmentForm
              title="新增环境"
              draft={draft}
              error={error}
              saving={saving}
              onChange={setDraft}
              onSave={save}
              onCancel={() => {
                setEditingId(null);
                setError("");
              }}
            />
          ) : null}
        </div>
      ) : editingId === "new" ? (
        <div className="bb-env-cards">
          <EnvironmentForm
            title="新增环境"
            draft={draft}
            error={error}
            saving={saving}
            onChange={setDraft}
            onSave={save}
            onCancel={() => {
              setEditingId(null);
              setError("");
            }}
          />
        </div>
      ) : null}

      {editingId === null && error ? <p className="bb-error">{error}</p> : null}

      {designUrl || docsUrl || documents.length > 0 ? (
        <div className="bb-env-docs">
          {designUrl || docsUrl ? (
            <dl className="bb-profile-grid">
              {designUrl ? (
                <>
                  <dt>{profileField("design_url").label}</dt>
                  <dd>
                    {designHref ? (
                      <a href={designHref} target="_blank" rel="noreferrer">
                        {designUrl}
                      </a>
                    ) : (
                      designUrl
                    )}
                  </dd>
                </>
              ) : null}
              {docsUrl ? (
                <>
                  <dt>{profileField("docs_url").label}</dt>
                  <dd>
                    {docsHref ? (
                      <a href={docsHref} target="_blank" rel="noreferrer">
                        {docsUrl}
                      </a>
                    ) : (
                      docsUrl
                    )}
                  </dd>
                </>
              ) : null}
            </dl>
          ) : null}
          {documents.length > 0 ? (
            <ul className="bb-doc-list">
              {documents.map((doc) => (
                <li key={doc.id}>
                  <a
                    href={`/api/projects/${projectId}/documents/${doc.id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {doc.kind === "design" ? "设计稿" : "需求文档"} · {doc.filename}
                    {isAskReadableDocument(doc.filename) ? " · 问答可读" : " · 问答读不到正文"}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function EnvironmentForm({
  title,
  draft,
  error,
  saving,
  onChange,
  onSave,
  onCancel,
}: {
  title: string;
  draft: Draft;
  error: string;
  saving: boolean;
  onChange: (next: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <article className="bb-card bb-env-card bb-env-form">
      <h3>{title}</h3>
      <div className="bb-env-form-fields">
        <label className="bb-label" htmlFor="env-name">
          名称
        </label>
        <input
          id="env-name"
          className="bb-input"
          value={draft.name}
          maxLength={40}
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
        />
        <label className="bb-label" htmlFor="env-kind">
          分类
        </label>
        <select
          id="env-kind"
          className="bb-select"
          value={draft.kind}
          onChange={(event) =>
            onChange({ ...draft, kind: event.target.value as EnvironmentKind })
          }
        >
          {KIND_OPTIONS.map((kind) => (
            <option key={kind} value={kind}>
              {ENVIRONMENT_KIND_LABEL[kind]}
            </option>
          ))}
        </select>
        <label className="bb-label" htmlFor="env-url">
          地址
        </label>
        <input
          id="env-url"
          className="bb-input"
          value={draft.url}
          maxLength={500}
          inputMode="url"
          placeholder="https://"
          onChange={(event) => onChange({ ...draft, url: event.target.value })}
        />
        <label className="bb-label" htmlFor="env-how">
          怎么连、怎么验
        </label>
        <textarea
          id="env-how"
          className="bb-textarea"
          rows={3}
          value={draft.how_to_verify}
          onChange={(event) => onChange({ ...draft, how_to_verify: event.target.value })}
        />
        <label className="bb-label" htmlFor="env-notes">
          说明
        </label>
        <textarea
          id="env-notes"
          className="bb-textarea"
          rows={2}
          value={draft.notes}
          onChange={(event) => onChange({ ...draft, notes: event.target.value })}
        />
        <label className="bb-label" htmlFor="env-owner">
          负责人
        </label>
        <input
          id="env-owner"
          className="bb-input"
          value={draft.owner}
          maxLength={80}
          onChange={(event) => onChange({ ...draft, owner: event.target.value })}
        />
        <label className="bb-checkline">
          <input
            type="checkbox"
            checked={draft.is_default}
            onChange={(event) => onChange({ ...draft, is_default: event.target.checked })}
          />
          默认验收环境
        </label>
        <p className="bb-muted bb-field-hint">
          不要写密码、Token 或密钥。默认验收环境供 Agent 复现和验收优先打开。
        </p>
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
    </article>
  );
}
