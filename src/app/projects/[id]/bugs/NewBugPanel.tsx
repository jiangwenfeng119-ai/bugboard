"use client";

import { ClipboardEvent, FormEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AskBeforeReport } from "./AskBeforeReport";
import {
  AttachmentComposer,
  type PendingFile,
} from "@/components/AttachmentComposer";
import { CaptureTools } from "@/components/CaptureTools";
import { IconTicket } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { notifyActionInboxChanged } from "@/lib/action-inbox-refresh";
import { BUG_BODY_TEMPLATE, bugBodyUntouched } from "@/lib/bug-body";
import { newBugDraftHref } from "@/lib/new-bug-draft-href";
import { TEST_BUG_PREFILL_KEY, type TestBugPrefill } from "@/lib/test-handbook-prefill";
import { BUG_BODY_MAX, BUG_TITLE_MAX } from "@/lib/limits";
import type { Stroke } from "@/lib/strokes";
import { PRIORITY_HINT, PRIORITY_LABEL, type Priority } from "@/lib/types";

const PRIORITIES = Object.keys(PRIORITY_LABEL) as Priority[];

function draftStorageKey(projectId: number) {
  return `bb-new-bug-draft:${projectId}`;
}

type SavedBugDraft = {
  title: string;
  body: string;
  priority: Priority;
  materialNote: string;
  quote: string;
  steps: string[];
  confidence: string;
  openQuestion: string;
};

function newThreadId() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
}

export function NewBugPanel({
  projectId,
  repoUrl = "",
  branch = "",
  initialDraftId = null,
  canSaveKnowledge = false,
  viewerLabel = "",
}: {
  projectId: number;
  repoUrl?: string;
  branch?: string;
  initialDraftId?: number | null;
  canSaveKnowledge?: boolean;
  viewerLabel?: string;
}) {
  const router = useRouter();
  const titleId = useId();
  const priorityId = useId();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState(BUG_BODY_TEMPLATE);
  const [priority, setPriority] = useState<Priority>("p2");
  const [materialNote, setMaterialNote] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [quote, setQuote] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [confidence, setConfidence] = useState("");
  const [openQuestion, setOpenQuestion] = useState("");
  const [stepId, setStepId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [ending, setEnding] = useState(false);
  const [draftId, setDraftId] = useState<number | null>(null);
  const [threadId, setThreadId] = useState("");
  const [unsentQuestion, setUnsentQuestion] = useState("");
  const [asked, setAsked] = useState(false);
  const requestId = useRef("");
  const loadedDraft = useRef<number | null>(null);
  const ignoreInitial = useRef(false);
  const draftIdRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
    const raw = sessionStorage.getItem(TEST_BUG_PREFILL_KEY);
    if (!raw) return;
    sessionStorage.removeItem(TEST_BUG_PREFILL_KEY);
    try {
      const parsed = JSON.parse(raw) as TestBugPrefill;
      if (!parsed.stepId || !parsed.title || !parsed.body) return;
      setTitle(parsed.title);
      setBody(parsed.body);
      setPriority("p2");
      setStepId(parsed.stepId);
      setOpen(true);
      if (parsed.imageUrl) {
        void fetch(parsed.imageUrl)
          .then(async (res) => {
            if (!res.ok) return;
            const blob = await res.blob();
            const file = new File([blob], "对照截图.png", { type: blob.type || "image/png" });
            setFiles((prev) => appendPending(prev, [file]).next);
          })
          .catch(() => undefined);
      }
    } catch {
      // 坏掉的预填直接丢掉，仍从空白新建报障开始。
    }
  }, []);

  function persistDraft() {
    if (typeof window === "undefined") return;
    const empty =
      !title.trim() &&
      bugBodyUntouched(body) &&
      !materialNote.trim() &&
      !quote.trim() &&
      !steps.length &&
      !confidence.trim() &&
      !openQuestion.trim() &&
      priority === "p2";
    if (empty) {
      window.localStorage.removeItem(draftStorageKey(projectId));
      return;
    }
    const payload: SavedBugDraft = {
      title,
      body,
      priority,
      materialNote,
      quote,
      steps,
      confidence,
      openQuestion,
    };
    window.localStorage.setItem(draftStorageKey(projectId), JSON.stringify(payload));
  }

  function resetDraft() {
    setFiles((prev) => {
      for (const file of prev) {
        if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
      }
      return [];
    });
    setTitle("");
    setBody(BUG_BODY_TEMPLATE);
    setPriority("p2");
    setMaterialNote("");
    setQuote("");
    setSteps([]);
    setStrokes([]);
    setConfidence("");
    setOpenQuestion("");
    setError("");
    setStepId(null);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(draftStorageKey(projectId));
    }
  }

  function addCapturedFile(file: File) {
    setFiles((prev) => appendPending(prev, [file]).next);
  }

  function onSheetPaste(event: ClipboardEvent<HTMLFormElement>) {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof Element && target.closest(".bb-ask")) return;
    const images = imageFilesFromClipboard(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    const { next, message } = appendPending(files, images);
    if (message) setError(message);
    if (next.length !== files.length) {
      setFiles(next);
      requestAnimationFrame(() => {
        document.getElementById(`${titleId}-materials`)?.scrollIntoView({ block: "nearest" });
      });
    }
  }

  function applySpoken(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setQuote(clean);
    setTitle((current) => current.trim() || Array.from(clean).slice(0, 42).join(""));
    setBody((current) => (bugBodyUntouched(current) ? clean : current));
  }

  function closePanel() {
    persistDraft();
    setOpen(false);
    setFiles((prev) => {
      for (const file of prev) {
        if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
      }
      return [];
    });
    setStrokes([]);
    setError("");
    requestId.current = "";
  }

  function openPanel() {
    ignoreInitial.current = true;
    loadedDraft.current = null;
    draftIdRef.current = null;
    setDraftId(null);
    setThreadId(newThreadId());
    setUnsentQuestion("");
    setAsked(false);
    setTitle("");
    setBody(BUG_BODY_TEMPLATE);
    setPriority("p2");
    setMaterialNote("");
    setQuote("");
    setSteps([]);
    setConfidence("");
    setOpenQuestion("");
    setError("");
    setOpen(true);
  }

  function syncDraftUrl(draftId: number | null) {
    if (typeof window === "undefined") return;
    const next = newBugDraftHref(window.location.pathname, window.location.search, draftId);
    const current = `${window.location.pathname}${window.location.search}`;
    if (next !== current) router.replace(next, { scroll: false });
  }

  function ensureRequestId() {
    if (!requestId.current) requestId.current = crypto.randomUUID();
    return requestId.current;
  }

  useEffect(() => {
    if (!open) return;
    document.body.classList.add("bb-sheet-open");
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Image preview / other overlays mark the body; Esc should only dismiss them.
      if (document.body.classList.contains("bb-modal-open")) return;
      closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("bb-sheet-open");
      window.removeEventListener("keydown", onKey);
    };
    // closePanel closes the sheet; avoid rebinding Escape on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    persistDraft();
    // 侧栏开着时把标题/描述等写进本机，关掉或刷新也能续上；附件仍只在当次会话。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, title, body, priority, materialNote, quote, steps, confidence, openQuestion, projectId]);

  useEffect(() => {
    if (!initialDraftId || ignoreInitial.current) return;
    let cancelled = false;
    loadedDraft.current = initialDraftId;
    void (async () => {
      const res = await fetch(`/api/projects/${projectId}/ask-drafts/${initialDraftId}`);
      const data = (await res.json().catch(() => ({}))) as {
        draft?: {
          id: number;
          threadId: string;
          title: string;
          body: string;
          priority: Priority;
          unsentQuestion: string;
          status: string;
        };
      };
      if (cancelled || !res.ok || !data.draft || data.draft.status !== "open") return;
      draftIdRef.current = data.draft.id;
      setDraftId(data.draft.id);
      setThreadId(data.draft.threadId);
      setTitle(data.draft.title);
      setBody(data.draft.body || BUG_BODY_TEMPLATE);
      setPriority(data.draft.priority);
      setUnsentQuestion(data.draft.unsentQuestion || "");
      setAsked(true);
      setOpen(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [initialDraftId, projectId]);

  useEffect(() => {
    if (!open || !threadId) return;
    const handle = window.setTimeout(() => {
      void (async () => {
        const res = await fetch(`/api/projects/${projectId}/ask-drafts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: draftId,
            threadId,
            title,
            body,
            priority,
            unsentQuestion,
            asked,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { draft?: { id: number } | null };
        if (!res.ok || !data.draft) return;
        if (!draftId) {
          draftIdRef.current = data.draft.id;
          loadedDraft.current = data.draft.id;
          setDraftId(data.draft.id);
          syncDraftUrl(data.draft.id);
          notifyActionInboxChanged();
        }
      })();
    }, 400);
    return () => window.clearTimeout(handle);
  }, [open, threadId, title, body, priority, unsentQuestion, asked, draftId, projectId, router]);

  async function persistOpenDraft() {
    if (!threadId) return draftId;
    const res = await fetch(`/api/projects/${projectId}/ask-drafts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: draftId, threadId, title, body, priority, unsentQuestion, asked }),
    });
    const data = (await res.json().catch(() => ({}))) as { draft?: { id: number } | null };
    if (!res.ok || !data.draft) return draftIdRef.current;
    draftIdRef.current = data.draft.id;
    if (data.draft.id !== draftId) {
      loadedDraft.current = data.draft.id;
      setDraftId(data.draft.id);
    }
    return data.draft.id;
  }

  async function endDraft() {
    if (ending) return;
    setEnding(true);
    setError("");
    try {
      const id = await persistOpenDraft();
      if (!id) {
        setOpen(false);
        return;
      }
      const res = await fetch(`/api/projects/${projectId}/ask-drafts/${id}/end`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "没有结束");
        return;
      }
      notifyActionInboxChanged();
      ignoreInitial.current = true;
      setOpen(false);
      syncDraftUrl(null);
      router.refresh();
    } finally {
      setEnding(false);
    }
  }

  function buildBugForm() {
    const form = new FormData();
    form.set("title", title);
    form.set("body", body);
    form.set("priority", priority);
    form.set("clientRequestId", ensureRequestId());
    if (draftIdRef.current) form.set("askDraftId", String(draftIdRef.current));
    if (stepId != null) form.set("stepId", String(stepId));
    form.set("quote", quote);
    form.set("steps", JSON.stringify(steps));
    form.set("strokes", JSON.stringify(strokes));
    form.set("confidence", confidence);
    form.set("openQuestion", openQuestion);
    for (const f of files) form.append("files", f.file, f.file.name);
    return form;
  }

  async function postBug() {
    const res = await fetch(`/api/projects/${projectId}/bugs`, {
      method: "POST",
      body: buildBugForm(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      bug?: { id?: number };
    };
    if (!res.ok) {
      const failure = new Error(data.error || `创建失败（HTTP ${res.status}）`);
      (failure as Error & { http?: boolean }).http = true;
      throw failure;
    }
    if (!data.bug?.id) throw new Error("创建失败");
    return data.bug.id;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const savedDraftId = await persistOpenDraft();
      if (savedDraftId && savedDraftId !== draftId) setDraftId(savedDraftId);
      let bugId: number;
      try {
        bugId = await postBug();
      } catch (err) {
        const http = err instanceof Error && "http" in err;
        if (http) throw err;
        await new Promise((resolve) => window.setTimeout(resolve, 400));
        bugId = await postBug();
      }
      resetDraft();
      requestId.current = "";
      notifyActionInboxChanged();
      setOpen(false);
      router.push(`/bugs/${bugId}`);
      router.refresh();
    } catch (err) {
      const http = err instanceof Error && "http" in err;
      setError(http && err instanceof Error ? err.message : "网络异常，请重试");
    } finally {
      setLoading(false);
    }
  }

  const sheet = open ? (
    <div className="bb-panel" role="presentation">
      <button
        type="button"
        className="bb-panel-backdrop"
        aria-label="关闭新建报障"
        onClick={closePanel}
      />
      <form
        className="bb-panel-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={onSubmit}
        onPaste={onSheetPaste}
      >
        <div className="bb-sheet-head">
          <div>
            <SectionTitle id={titleId} size="md" icon={<IconTicket size={22} />}>
              新建报障
            </SectionTitle>
            <p className="bb-muted">现象清楚就直接写。不确定有没有这个功能，可以先问。</p>
          </div>
          <button type="button" className="bb-btn bb-btn-ghost" onClick={closePanel}>
            关闭
          </button>
        </div>

        <div className="bb-sheet-body">
          <AskBeforeReport
            projectId={projectId}
            title={title}
            body={body}
            repoUrl={repoUrl}
            branch={branch}
            files={files}
            controlledThreadId={threadId}
            canSaveKnowledge={canSaveKnowledge}
            viewerLabel={viewerLabel}
            seed={unsentQuestion}
            onQuestion={setUnsentQuestion}
            onActivity={(activity) => setAsked(activity.asked)}
            onBeforeAsk={async () => {
              setAsked(true);
            }}
            onFill={(next) => {
              setTitle(next.title);
              setBody(next.body);
              if (next.priority) setPriority(next.priority);
              setMaterialNote(next.attachment || "");
              requestAnimationFrame(() => {
                const field = document.getElementById(`${titleId}-title`);
                field?.scrollIntoView({ block: "nearest" });
                field?.focus();
              });
            }}
          />

          <div className="bb-report-fields">
            <div className="bb-field">
              <label className="bb-label" htmlFor={`${titleId}-title`}>
                标题
              </label>
              <input
                id={`${titleId}-title`}
                className="bb-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="一句话说明哪里不对"
                maxLength={BUG_TITLE_MAX}
                autoFocus
                required
              />
            </div>

            <div className="bb-field bb-materials" id={`${titleId}-materials`}>
              <div className="bb-label">材料</div>
              <AttachmentComposer
                files={files}
                onChange={setFiles}
                compact
                lead="在标题、描述或这里直接粘贴图片，也可以拖进来。"
                hint="圈图和口述会写进这张单。走查会离开本页，先整理草稿再提交。单个不超过 50MB，最多 20 个。"
                toolbar={(openFiles) => (
                  <CaptureTools
                    projectId={projectId}
                    essentials
                    onAddFiles={openFiles}
                    draftPending={Boolean(
                      title.trim() || !bugBodyUntouched(body) || files.length || quote.trim()
                    )}
                    onSnap={({ file, note, strokes: marks }) => {
                      addCapturedFile(file);
                      setStrokes(marks);
                      applySpoken(note);
                    }}
                    onVoice={({ file, text }) => {
                      addCapturedFile(file);
                      applySpoken(text);
                    }}
                  />
                )}
              />
              {materialNote ? <p className="bb-field-hint">附件建议：{materialNote}</p> : null}
            </div>

            <div className="bb-field">
              <label className="bb-label" htmlFor={`${titleId}-body`}>
                描述
              </label>
              <textarea
                id={`${titleId}-body`}
                className="bb-textarea"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="写清环境、步骤、期望和实际"
                maxLength={BUG_BODY_MAX}
                rows={8}
              />
              <p className="bb-field-hint">支持 Markdown：二级标题、空行分段、1. 步骤。</p>
            </div>

            <div className="bb-field">
              <div className="bb-label" id={priorityId}>
                优先级
              </div>
              <div className="bb-priority-grid" role="radiogroup" aria-labelledby={priorityId}>
                {PRIORITIES.map((p) => {
                  const name = PRIORITY_LABEL[p].replace(/^P\d\s*/, "");
                  return (
                    <label
                      key={p}
                      className={`bb-priority-card is-${p}${priority === p ? " is-on" : ""}`}
                    >
                      <input
                        type="radio"
                        name={`${titleId}-priority`}
                        checked={priority === p}
                        onChange={() => setPriority(p)}
                      />
                      <span className={`bb-priority-kicker bb-priority-${p}`}>
                        {p.toUpperCase()}
                      </span>
                      <strong>{name}</strong>
                    </label>
                  );
                })}
              </div>
              <p className="bb-field-hint bb-priority-note">{PRIORITY_HINT[priority]}</p>
            </div>

            {error ? <p className="bb-error">{error}</p> : null}
          </div>
        </div>

        <div className="bb-sheet-foot">
          <button type="button" className="bb-btn bb-btn-ghost" onClick={() => void endDraft()} disabled={loading || ending}>
            {ending ? "结束中…" : "结束"}
          </button>
          <button className="bb-btn" type="submit" disabled={loading || ending}>
            {loading ? "提交中…" : "提交报障"}
          </button>
        </div>
      </form>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        className="bb-btn"
        onClick={() => {
          ensureRequestId();
          openPanel();
        }}
      >
        新建报障
      </button>
      {mounted && sheet ? createPortal(sheet, document.body) : null}
    </>
  );
}

function imageFilesFromClipboard(data: DataTransfer | null) {
  if (!data) return [];
  const found: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) found.push(file);
    }
  }
  if (found.length) return found;
  return Array.from(data.files ?? []).filter((file) => file.type.startsWith("image/"));
}

function appendPending(prev: PendingFile[], incoming: File[]) {
  const next = [...prev];
  let message = "";
  for (const file of incoming) {
    if (file.size > 50 * 1024 * 1024) {
      message = `「${file.name || "图片"}」超过 50MB`;
      continue;
    }
    if (next.length >= 20) {
      message = "附件不能超过 20 个";
      break;
    }
    next.push({
      id: `${Date.now()}-${next.length}-${file.name}`,
      file,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
    });
  }
  return { next, message };
}
