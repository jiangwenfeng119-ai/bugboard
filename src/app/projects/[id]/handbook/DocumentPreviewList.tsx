"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isAskReadableDocument } from "@/lib/document-text-shared";
import type { ProjectDocument } from "@/lib/project-documents";

type Excerpt = {
  filename: string;
  text: string;
  truncated: boolean;
  unreadReason: string;
  zipFiles: string[];
  download: string;
};

export function DocumentPreviewList({
  projectId,
  documents,
}: {
  projectId: number;
  documents: ProjectDocument[];
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const open = documents.find((doc) => doc.id === openId) || null;
  return (
    <>
      <ul className="bb-doc-list">
        {documents.map((doc) => (
          <li key={doc.id}>
            <button type="button" className="bb-doc-preview-btn" onClick={() => setOpenId(doc.id)}>
              {doc.kind === "design" ? "设计稿" : "需求文档"} · {doc.filename}
              {isAskReadableDocument(doc.filename) ? " · 问答可读" : " · 问答读不到正文"}
            </button>
            <a href={`/api/projects/${projectId}/documents/${doc.id}`} target="_blank" rel="noreferrer">
              下载
            </a>
          </li>
        ))}
      </ul>
      {open ? (
        <DocumentPreviewDialog
          projectId={projectId}
          doc={open}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

function DocumentPreviewDialog({
  projectId,
  doc,
  onClose,
}: {
  projectId: number;
  doc: ProjectDocument;
  onClose: () => void;
}) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.classList.add("bb-modal-open");
    cardRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("bb-modal-open");
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setExcerpt(null);
    setError("");
    void fetch(`/api/projects/${projectId}/documents/${doc.id}/excerpt`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as Excerpt & { error?: string };
        if (!res.ok) throw new Error(data.error || "读不到这份文档");
        if (!cancelled) setExcerpt(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "读不到这份文档");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, doc.id]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="bb-modal">
      <button type="button" className="bb-modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div
        ref={cardRef}
        className="bb-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 id={titleId}>{doc.filename}</h2>
        {error ? <p className="bb-error">{error}</p> : null}
        {!excerpt && !error ? <p className="bb-muted">正在读这份文档</p> : null}
        {excerpt?.zipFiles.length ? (
          <ul className="bb-doc-zip">
            {excerpt.zipFiles.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        ) : null}
        {excerpt?.text ? <pre className="bb-attachment-text">{excerpt.text}</pre> : null}
        {excerpt && !excerpt.text ? (
          <p className="bb-muted">{excerpt.unreadReason || "这份文件读不到正文。"}</p>
        ) : null}
        {excerpt?.truncated ? <p className="bb-muted">只显示前 4000 字，完整内容请下载。</p> : null}
        <div className="bb-ask-actions">
          <a className="bb-btn bb-btn-secondary" href={`/api/projects/${projectId}/documents/${doc.id}`}>
            下载
          </a>
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
