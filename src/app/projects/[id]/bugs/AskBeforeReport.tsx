"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bugBodyUntouched } from "@/lib/bug-body";
import {
  answerWithoutJudgment,
  askContinueLabel,
  askFillLabel,
  askOffersFiling,
  askShowsDraftHint,
  explainAskFailure,
  filingPreview,
  isAskSummarizeQuestion,
  judgmentLabel,
  shouldSendQueuedAsk,
  type AskJudgment,
  type AskStatus,
} from "@/lib/ask-core";
import {
  KNOWLEDGE_CATEGORY_LABEL,
  USER_KNOWLEDGE_CATEGORIES,
  type KnowledgeCategory,
} from "@/lib/project-knowledge-shared";
import type { Priority } from "@/lib/types";
import { IconMessage } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { filesFromClipboard, pickAskPictures } from "@/lib/ask-paste";
import { joinAskSpeech, speechSupported, startLiveSpeech } from "@/components/live-speech";
import type { PendingFile } from "@/components/AttachmentComposer";
import { ImageLightbox } from "@/components/ImageLightbox";
import { AskAnswer } from "@/components/AskAnswer";

function askForm(input: {
  question: string;
  threadId: string;
  force: boolean;
  draft: string;
  files: PendingFile[];
  imageIds: number[];
}) {
  const form = new FormData();
  form.set("question", input.question);
  form.set("threadId", input.threadId);
  form.set("force", input.force ? "1" : "");
  form.set("draft", input.draft);
  form.set("attachmentIds", input.imageIds.join(","));
  for (const item of input.files) form.append("image", item.file, item.file.name);
  return form;
}

function newThreadId() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
}

function threadStorageKey(projectId: number, frame: string) {
  return `bb-ask-thread:${projectId}:${frame}`;
}

type AskRun = {
  id: number;
  question: string;
  status: AskStatus;
  judgment: AskJudgment;
  answer: string;
  statusLine: string;
  error: string;
  cached: boolean;
  updatedAt: string;
};

type KnowledgeDraft = {
  runId: number;
  category: KnowledgeCategory;
  title: string;
  body: string;
  truncated: boolean;
};

function knowledgeDraftFromTurn(turn: AskRun): KnowledgeDraft {
  const fullBody = answerWithoutJudgment(turn.answer).trim();
  return {
    runId: turn.id,
    category: "faq",
    title: Array.from(turn.question.trim()).slice(0, 120).join(""),
    body: fullBody.slice(0, 4000),
    truncated: fullBody.length > 4000,
  };
}

export function AskBeforeReport({
  projectId,
  title,
  body,
  repoUrl = "",
  branch = "",
  seed = "",
  onFill,
  files = [],
  imageIds = [],
  frame = "file",
  controlledThreadId = "",
  onQuestion,
  onBeforeAsk,
  onActivity,
  canSaveKnowledge = false,
  viewerLabel = "",
}: {
  projectId: number;
  title: string;
  body: string;
  repoUrl?: string;
  branch?: string;
  seed?: string;
  onFill?: (next: { title: string; body: string; priority?: Priority | ""; attachment?: string }) => void;
  files?: PendingFile[];
  imageIds?: number[];
  /** file: 建单前提问。locate: 已有报障上对照代码，标题由外层折叠条承担。 */
  frame?: "file" | "locate";
  /** 新建报障草稿拥有线程编号。对照代码仍自己记。 */
  controlledThreadId?: string;
  onQuestion?: (text: string) => void;
  onBeforeAsk?: () => Promise<void>;
  onActivity?: (activity: { asked: boolean; streaming: boolean }) => void;
  /** 账号管理员可在已完成回答下点「存为知识」。 */
  canSaveKnowledge?: boolean;
  /** 弹窗「来源」行显示的当前账号名称。 */
  viewerLabel?: string;
}) {
  const labelId = useId();
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const [mounted, setMounted] = useState(false);
  const [threadId, setThreadId] = useState(() => newThreadId());
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<AskRun[]>([]);
  const [sending, setSending] = useState(false);
  const [restoring, setRestoring] = useState(frame === "file");
  const [hint, setHint] = useState("");
  const [formError, setFormError] = useState("");
  const [hearing, setHearing] = useState(false);
  const [canHear, setCanHear] = useState(false);
  const [pasted, setPasted] = useState<PendingFile[]>([]);
  const [pendingFill, setPendingFill] = useState<{
    title: string;
    body: string;
    priority: Priority | "";
    attachment: string;
  } | null>(null);
  const [knowledgeDraft, setKnowledgeDraft] = useState<KnowledgeDraft | null>(null);
  const [knowledgeError, setKnowledgeError] = useState("");
  const [knowledgeSaving, setKnowledgeSaving] = useState(false);
  const pastedRef = useRef(pasted);
  pastedRef.current = pasted;
  const speechRef = useRef<ReturnType<typeof startLiveSpeech>>(null);
  const speechBaseRef = useRef("");
  const speechPartialRef = useRef("");
  const hearingRef = useRef(false);
  const armedRef = useRef(false);
  const questionLive = useRef("");
  const liveId = [...turns].reverse().find((turn) => turn.status === "streaming")?.id ?? 0;

  useEffect(() => {
    setMounted(true);
    return () => {
      for (const item of pastedRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      try {
        speechRef.current?.stop();
      } catch {
        // 已停过
      }
      speechRef.current = null;
      hearingRef.current = false;
    };
  }, []);

  useEffect(() => {
    setCanHear(speechSupported());
  }, []);

  useEffect(() => {
    if (seed) setQuestion((current) => current || seed);
  }, [seed]);

  useEffect(() => {
    if (frame !== "file") {
      setRestoring(false);
      return;
    }
    let cancelled = false;
    const key = threadStorageKey(projectId, frame);
    const controlled = controlledThreadId && /^[A-Za-z0-9_-]{8,64}$/.test(controlledThreadId) ? controlledThreadId : "";
    const saved = controlled || (typeof window !== "undefined" ? window.localStorage.getItem(key) : "") || "";
    const resumeId = /^[A-Za-z0-9_-]{8,64}$/.test(saved) ? saved : "";
    if (!resumeId) {
      const id = newThreadId();
      setThreadId(id);
      if (!controlled) window.localStorage.setItem(key, id);
      setRestoring(false);
      return;
    }
    setThreadId(resumeId);
    void (async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/ask?threadId=${encodeURIComponent(resumeId)}`);
        const data = (await res.json().catch(() => ({}))) as { runs?: AskRun[]; error?: string };
        if (cancelled) return;
        if (res.ok && Array.isArray(data.runs) && data.runs.length) {
          setTurns(data.runs);
          const last = data.runs[data.runs.length - 1];
          if (last?.status === "streaming") {
            setHint("上次提问还在对照代码。答完会留在这里。");
          } else {
            setHint("已恢复上次问答。可以继续提问。");
          }
        }
      } catch {
        // 恢复失败就当新对话
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, frame, controlledThreadId]);

  useEffect(() => {
    if (!liveId) return;
    const source = new EventSource(`/api/projects/${projectId}/ask/${liveId}/events`);
    const apply = (run: AskRun) => {
      setTurns((prev) => prev.map((item) => (item.id === run.id ? run : item)));
    };
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as { run?: AskRun };
        if (!data.run) return;
        apply(data.run);
        if (data.run.status !== "streaming") {
          source.close();
          const pending = questionLive.current.trim();
          const send = shouldSendQueuedAsk({ armed: armedRef.current, status: data.run.status });
          armedRef.current = false;
          if (send && pending) void ask(pending, false);
        }
      } catch {
        // 半包的事件留给下一次
      }
    };
    return () => source.close();
  }, [liveId, projectId]);

  const streaming = liveId !== 0;

  useEffect(() => {
    questionLive.current = question;
  }, [question]);

  useEffect(() => {
    if (streaming) armedRef.current = true;
  }, [streaming]);

  useEffect(() => {
    onActivity?.({ asked: turns.length > 0, streaming });
  }, [onActivity, streaming, turns.length]);

  useEffect(() => {
    if (!pendingFill) return;
    document.body.classList.add("bb-modal-open");
    return () => document.body.classList.remove("bb-modal-open");
  }, [pendingFill]);

  useEffect(() => {
    if (!knowledgeDraft) return;
    document.body.classList.add("bb-modal-open");
    return () => document.body.classList.remove("bb-modal-open");
  }, [knowledgeDraft]);

  function showSpeech(base: string, partial: string) {
    setQuestion(joinAskSpeech(base, partial));
  }

  function commitSpeechPartial() {
    const partial = speechPartialRef.current.trim();
    speechPartialRef.current = "";
    if (!partial) return;
    speechBaseRef.current = joinAskSpeech(speechBaseRef.current, partial);
    showSpeech(speechBaseRef.current, "");
  }

  function stopHearing() {
    const handle = speechRef.current;
    speechRef.current = null;
    hearingRef.current = false;
    commitSpeechPartial();
    setHearing(false);
    if (!handle) return;
    try {
      handle.stop();
    } catch {
      // 浏览器已结束识别
    }
  }

  function startHearing() {
    if (hearingRef.current || sending || streaming) return;
    speechBaseRef.current = question;
    speechPartialRef.current = "";
    const handle = startLiveSpeech({
      onPartial: (text) => {
        if (!hearingRef.current) return;
        // 停顿时 interim 会变空；把上一句未定稿的字先留下，避免输入框被清空
        if (!text) {
          commitSpeechPartial();
          return;
        }
        speechPartialRef.current = text;
        showSpeech(speechBaseRef.current, text);
      },
      onFinal: (text) => {
        if (!hearingRef.current) return;
        speechPartialRef.current = "";
        if (!text) {
          showSpeech(speechBaseRef.current, "");
          return;
        }
        speechBaseRef.current = joinAskSpeech(speechBaseRef.current, text);
        showSpeech(speechBaseRef.current, "");
      },
      onEnd: () => {
        if (!hearingRef.current) return;
        speechRef.current = null;
        hearingRef.current = false;
        commitSpeechPartial();
        setHearing(false);
      },
    });
    if (!handle) {
      setFormError("没有启动口述。请允许麦克风后重试，或直接打字。");
      return;
    }
    speechRef.current = handle;
    hearingRef.current = true;
    setHearing(true);
    setFormError("");
  }

  async function ask(text: string, force: boolean) {
    const clean = text.trim();
    if (!clean || sending) return;
    if (streaming && !force) {
      setHint("这次回答落地后会发出下一问。");
      return;
    }
    if (hearingRef.current) stopHearing();
    if (onBeforeAsk) {
      try {
        await onBeforeAsk();
      } catch {
        setFormError("草稿没有保存，问题先留在输入框里。");
        return;
      }
    }
    setSending(true);
    setFormError("");
    setHint("");
    try {
      const draft = [title.trim(), bugBodyUntouched(body) ? "" : body.trim()].filter(Boolean).join("\n\n").slice(0, 2000);
      const { chosen, dropped } = pickAskPictures(pasted, files);
      if (dropped) setHint("有的图片太大或超过 4 张，这次没带上。");
      const res = await fetch(
        `/api/projects/${projectId}/ask`,
        chosen.length
          ? {
              method: "POST",
              body: askForm({ question: clean, threadId, force, draft, files: chosen, imageIds }),
            }
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ question: clean, threadId, force, draft, attachmentIds: imageIds }),
            }
      );
      const data = (await res.json().catch(() => ({}))) as { run?: AskRun; error?: string };
      if (!res.ok || !data.run) {
        setFormError(data.error || "没有发出去");
        return;
      }
      setTurns((prev) => [...prev, data.run as AskRun]);
      if (frame === "file") {
        window.localStorage.setItem(threadStorageKey(projectId, frame), threadId);
      }
      if (!force) {
        setQuestion("");
        speechBaseRef.current = "";
        speechPartialRef.current = "";
      }
    } catch {
      setFormError("网络异常，请重试");
    } finally {
      setSending(false);
    }
  }

  async function stop(run: AskRun) {
    const res = await fetch(`/api/projects/${projectId}/ask/${run.id}/stop`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { run?: AskRun };
    if (data.run) setTurns((prev) => prev.map((item) => (item.id === data.run?.id ? data.run : item)));
  }

  function onPaste(event: React.ClipboardEvent) {
    if (sending || streaming) return;
    const found = filesFromClipboard(event.clipboardData, pasted.length);
    if (!found.files.length && !found.skipped) return;
    event.preventDefault();
    if (found.skipped) setHint("有的图片太大、格式不对，或已经超过 4 张，这次没带上。");
    else setHint("");
    if (!found.files.length) return;
    const text = event.clipboardData.getData("text/plain");
    if (text && event.target instanceof HTMLTextAreaElement) {
      const start = event.target.selectionStart ?? question.length;
      const end = event.target.selectionEnd ?? question.length;
      setQuestion((current) => `${current.slice(0, start)}${text}${current.slice(end)}`.slice(0, 2000));
    }
    setPasted((prev) => [
      ...prev,
      ...found.files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
  }

  function removePasted(id: string) {
    setPasted((prev) => {
      const item = prev.find((entry) => entry.id === id);
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
      return prev.filter((entry) => entry.id !== id);
    });
  }

  function fill(run: AskRun) {
    if (!onFill || !askOffersFiling(run.judgment)) return;
    const next = filingPreview({
      question: isAskSummarizeQuestion(run.question) ? "（报障总结）" : run.question,
      answer: run.answer,
    });
    setPendingFill(next);
  }

  function confirmFill() {
    if (!pendingFill || !onFill) return;
    onFill(pendingFill);
    const rank = pendingFill.priority ? pendingFill.priority.toUpperCase() : "";
    const head = rank
      ? `已写入标题、描述，优先级选了 ${rank}。请改完后再自己点提交报障。`
      : "已写入标题和描述。请改完后再自己点提交报障。";
    setHint(pendingFill.attachment ? `${head}附件：${pendingFill.attachment}` : head);
    setPendingFill(null);
  }

  function continueAsk() {
    setHint("接着写下一问。查代码可能要几分钟，关掉页面再从待办打开也能续上。");
    questionRef.current?.focus();
  }

  function startSaveKnowledge(turn: AskRun) {
    if (!canSaveKnowledge || turn.status !== "done" || !turn.answer.trim()) return;
    setKnowledgeError("");
    setKnowledgeDraft(knowledgeDraftFromTurn(turn));
  }

  async function saveKnowledge() {
    if (!knowledgeDraft || knowledgeSaving) return;
    const title = knowledgeDraft.title.trim();
    const body = knowledgeDraft.body.trim();
    if (!title) {
      setKnowledgeError("标题必填");
      return;
    }
    if (title.length > 120) {
      setKnowledgeError("标题不能超过 120 字");
      return;
    }
    if (body.length > 4000) {
      setKnowledgeError("正文不能超过 4000 字");
      return;
    }
    setKnowledgeSaving(true);
    setKnowledgeError("");
    try {
      const res = await fetch(`/api/projects/${projectId}/knowledge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: knowledgeDraft.category,
          title,
          body,
          sourceKind: "ask_run",
          sourceId: knowledgeDraft.runId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setKnowledgeError(data.error || "保存失败");
        return;
      }
      setKnowledgeDraft(null);
      setHint("已存为知识。可以在项目「产品」页的知识条目里查看和修改。");
    } catch {
      setKnowledgeError("网络异常，请重试");
    } finally {
      setKnowledgeSaving(false);
    }
  }

  const locating = frame === "locate";
  const latestDone = [...turns].reverse().find((turn) => turn.status === "done");

  return (
    <section
      className={locating ? "bb-ask is-locate" : "bb-ask"}
      aria-labelledby={locating ? undefined : labelId}
      aria-label={locating ? "对照代码" : undefined}
    >
      {locating ? null : (
        <div className="bb-ask-head">
          <SectionTitle as="h3" id={labelId} icon={<IconMessage size={16} />}>
            问问项目助理
          </SectionTitle>
          <p>
            先确认现在能不能做。只回答、只读代码，不改功能，也不替你提交。建议报障或没有把握时，可以点「明确了去报障」。没点提交报障前，不会进待产品经理确认。
          </p>
        </div>
      )}

      {restoring ? <p className="bb-ask-status">正在恢复上次问答…</p> : null}

      {turns.length > 0 ? (
        <div className="bb-ask-log">
          {turns.map((turn, index) => {
            const open = index === turns.length - 1;
            if (open) {
              return (
                <AskTurn
                  key={turn.id}
                  turn={turn}
                  repoUrl={repoUrl}
                  branch={branch}
                  canFile={Boolean(onFill)}
                  canSaveKnowledge={canSaveKnowledge}
                  onSaveKnowledge={() => startSaveKnowledge(turn)}
                  onStop={() => void stop(turn)}
                  onRefresh={() => void ask(turn.question, true)}
                  onRetry={() => void ask(turn.question, true)}
                />
              );
            }
            const label = judgmentLabel(turn.judgment);
            return (
              <details key={turn.id} className="bb-ask-earlier">
                <summary>{turn.question}</summary>
                {turn.answer ? <AskAnswer text={turn.answer} repoUrl={repoUrl} branch={branch} /> : null}
                {label ? <span className={`bb-ask-judge is-${turn.judgment}`}>{label}</span> : null}
                {turn.status === "done" && canSaveKnowledge && turn.answer.trim() ? (
                  <div className="bb-ask-actions">
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      onClick={() => startSaveKnowledge(turn)}
                    >
                      存为知识
                    </button>
                  </div>
                ) : null}
                {turn.error ? <p className="bb-error">{explainAskFailure(turn.error)}</p> : null}
                {turn.status === "failed" || turn.status === "reverted" ? (
                  <div className="bb-ask-actions">
                    <button
                      type="button"
                      className="bb-btn bb-btn-secondary"
                      disabled={sending || streaming}
                      onClick={() => void ask(turn.question, true)}
                    >
                      再问一次
                    </button>
                  </div>
                ) : null}
              </details>
            );
          })}
        </div>
      ) : null}

      {turns.length > 0 && !streaming ? (
        <div className="bb-ask-actions bb-ask-thread-actions">
          <button type="button" className="bb-btn bb-btn-secondary" onClick={continueAsk} disabled={sending}>
            {askContinueLabel()}
          </button>
          {turns[turns.length - 1]?.status === "failed" || turns[turns.length - 1]?.status === "reverted" ? (
            <button
              type="button"
              className="bb-btn"
              disabled={sending}
              onClick={() => void ask(turns[turns.length - 1].question, true)}
            >
              再问一次
            </button>
          ) : null}
          {latestDone && onFill && askOffersFiling(latestDone.judgment) ? (
            <button type="button" className="bb-btn" onClick={() => fill(latestDone)} disabled={sending}>
              {askFillLabel(latestDone.judgment)}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="bb-ask-form" onPaste={onPaste}>
        <label className="bb-label" htmlFor={`${labelId}-q`}>
          问题
        </label>
        <textarea
          id={`${labelId}-q`}
          ref={questionRef}
          className="bb-textarea bb-ask-input"
          value={question}
          maxLength={2000}
          rows={1}
          placeholder="例如：会员积分的入口在哪里？"
          disabled={sending || restoring}
          aria-describedby={hearing ? `${labelId}-hearing` : undefined}
          onChange={(event) => {
            const next = event.target.value;
            if (hearingRef.current) {
              speechBaseRef.current = next;
              speechPartialRef.current = "";
            }
            setQuestion(next);
            onQuestion?.(next);
          }}
          onKeyDown={(event) => {
            // IME 组合中（中文等输入法选词/确认）的 Enter 不能当成发送
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              void ask(question, false);
            }
          }}
        />
        {pasted.length ? (
          <ul className="bb-ask-shots">
            {pasted.map((item, index) => (
              <li key={item.id} className="bb-ask-shot">
                {item.previewUrl ? (
                  <ImageLightbox
                    src={item.previewUrl}
                    alt={`已贴上的截图 ${index + 1}`}
                    className="bb-ask-shot-img"
                  />
                ) : null}
                <button type="button" onClick={() => removePasted(item.id)}>
                  去掉
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {pasted.length ? <p className="bb-ask-hint">这些图会随提问送出。不需要时点去掉。</p> : null}
        <div className="bb-ask-actions">
          <button
            className="bb-btn bb-btn-secondary"
            type="button"
            disabled={sending || streaming || restoring || !question.trim()}
            onClick={() => void ask(question, false)}
          >
            {sending ? "发送中…" : "提问"}
          </button>
          {canHear ? (
            <button
              type="button"
              className="bb-btn bb-btn-ghost"
              disabled={sending || streaming || restoring}
              aria-pressed={hearing}
              onClick={() => {
                if (hearingRef.current) stopHearing();
                else startHearing();
              }}
            >
              {hearing ? "停止听写" : "口述问题"}
            </button>
          ) : null}
          <p id={hearing ? `${labelId}-hearing` : undefined} className="bb-field-hint">
            {hearing
              ? "正在听。说完后点「停止听写」或「提问」。"
              : frame === "file"
                ? "Enter 发送，Shift+Enter 换行。查代码可能要几分钟；关掉再开，问答和草稿都能续上。最多贴 4 张截图。"
                : "Enter 发送，Shift+Enter 换行。查代码可能要几分钟。最多贴 4 张截图。"}
          </p>
        </div>
      </div>
      {hint ? <p className="bb-ask-hint">{hint}</p> : null}
      {formError ? <p className="bb-error">{formError}</p> : null}
      {pendingFill && mounted
        ? createPortal(
            <div className="bb-modal" role="presentation">
              <button
                type="button"
                className="bb-modal-backdrop"
                aria-label="取消写入"
                onClick={() => setPendingFill(null)}
              />
              <div
                className="bb-modal-card bb-ask-fill-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={`${labelId}-fill`}
              >
                <div className="bb-sheet-head">
                  <div>
                    <h4 id={`${labelId}-fill`}>写入这张报障？</h4>
                    <p>确认后覆盖标题、描述和优先级。取消则表单不动。</p>
                  </div>
                </div>
                <div className="bb-sheet-body">
                  <p>
                    <strong>{pendingFill.title || "（无标题）"}</strong>
                    {pendingFill.priority ? ` · ${pendingFill.priority.toUpperCase()}` : ""}
                  </p>
                  <pre className="bb-ask-preview">{pendingFill.body}</pre>
                </div>
                <div className="bb-ask-fill-foot">
                  <button type="button" className="bb-btn bb-btn-ghost" onClick={() => setPendingFill(null)}>
                    取消
                  </button>
                  <button type="button" className="bb-btn" onClick={confirmFill}>
                    确认写入
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
      {knowledgeDraft && mounted
        ? createPortal(
            <div className="bb-modal" role="presentation">
              <button
                type="button"
                className="bb-modal-backdrop"
                aria-label="取消存为知识"
                onClick={() => {
                  if (!knowledgeSaving) setKnowledgeDraft(null);
                }}
              />
              <div
                className="bb-modal-card bb-ask-fill-dialog bb-knowledge-save-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={`${labelId}-knowledge`}
              >
                <div className="bb-sheet-head">
                  <div>
                    <h4 id={`${labelId}-knowledge`}>存为知识</h4>
                    <p>确认后写入项目「产品」页的知识条目，可在那里继续编辑。</p>
                  </div>
                </div>
                <div className="bb-sheet-body bb-knowledge-dialog-body">
                  <label className="bb-label" htmlFor={`${labelId}-knowledge-category`}>
                    分类
                  </label>
                  <select
                    id={`${labelId}-knowledge-category`}
                    className="bb-select"
                    value={knowledgeDraft.category}
                    disabled={knowledgeSaving}
                    onChange={(event) =>
                      setKnowledgeDraft({
                        ...knowledgeDraft,
                        category: event.target.value as KnowledgeCategory,
                      })
                    }
                  >
                    {USER_KNOWLEDGE_CATEGORIES.map((value) => (
                      <option key={value} value={value}>
                        {KNOWLEDGE_CATEGORY_LABEL[value]}
                      </option>
                    ))}
                  </select>
                  <label className="bb-label" htmlFor={`${labelId}-knowledge-title`}>
                    标题
                  </label>
                  <input
                    id={`${labelId}-knowledge-title`}
                    className="bb-input"
                    value={knowledgeDraft.title}
                    maxLength={120}
                    disabled={knowledgeSaving}
                    onChange={(event) =>
                      setKnowledgeDraft({ ...knowledgeDraft, title: event.target.value })
                    }
                  />
                  <label className="bb-label" htmlFor={`${labelId}-knowledge-body`}>
                    正文（Markdown，最多 4000 字）
                  </label>
                  <textarea
                    id={`${labelId}-knowledge-body`}
                    className="bb-textarea"
                    rows={10}
                    value={knowledgeDraft.body}
                    disabled={knowledgeSaving}
                    onChange={(event) =>
                      setKnowledgeDraft({ ...knowledgeDraft, body: event.target.value })
                    }
                  />
                  {knowledgeDraft.truncated ? (
                    <p className="bb-ask-status">
                      原回答超过 4000 字，这里只带了前 4000 字，请删改后再保存。
                    </p>
                  ) : null}
                  <p className="bb-muted bb-knowledge-source">
                    来源：问答 #{knowledgeDraft.runId} · {viewerLabel || "当前账号"}
                  </p>
                  {knowledgeError ? <p className="bb-error">{knowledgeError}</p> : null}
                </div>
                <div className="bb-ask-fill-foot">
                  <button
                    type="button"
                    className="bb-btn bb-btn-ghost"
                    disabled={knowledgeSaving}
                    onClick={() => setKnowledgeDraft(null)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="bb-btn"
                    disabled={knowledgeSaving}
                    onClick={() => void saveKnowledge()}
                  >
                    {knowledgeSaving ? "保存中…" : "确认保存"}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </section>
  );
}

function AskTurn({
  turn,
  repoUrl,
  branch,
  canFile,
  canSaveKnowledge,
  onSaveKnowledge,
  onStop,
  onRefresh,
  onRetry,
}: {
  turn: AskRun;
  repoUrl: string;
  branch: string;
  canFile: boolean;
  canSaveKnowledge: boolean;
  onSaveKnowledge: () => void;
  onStop: () => void;
  onRefresh: () => void;
  onRetry: () => void;
}) {
  const label = judgmentLabel(turn.judgment);
  return (
    <article className="bb-ask-turn" aria-live="polite">
      <p className="bb-ask-q">
        <span>问</span>
        {turn.question}
      </p>
      {turn.status === "streaming" ? (
        <WaitingLine text={turn.statusLine || "正在准备回答"} />
      ) : null}
      {turn.status !== "streaming" && turn.answer ? (
        <AskAnswer text={turn.answer} repoUrl={repoUrl} branch={branch} />
      ) : null}
      {label ? <p className={`bb-ask-judge is-${turn.judgment}`}>{label}</p> : null}
      {turn.cached ? (
        <p className="bb-ask-cache">
          沿用上次 · 代码未变
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onRefresh}>
            重新查
          </button>
        </p>
      ) : null}
      {turn.error ? <p className="bb-error">{explainAskFailure(turn.error)}</p> : null}
      {turn.status === "failed" || turn.status === "reverted" ? (
        <div className="bb-ask-actions">
          <button type="button" className="bb-btn" onClick={onRetry}>
            再问一次
          </button>
        </div>
      ) : null}
      {turn.status === "streaming" ? (
        <div className="bb-ask-actions">
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onStop}>
            停止
          </button>
        </div>
      ) : null}
      {turn.status === "streaming" && canFile ? (
        <p className="bb-ask-status">查代码时可以写下下一问，这次回答落地后会发出。</p>
      ) : null}
      {turn.status === "done" && canFile && askShowsDraftHint(turn.judgment) ? (
        <p className="bb-ask-status">点「明确了去报障」会先确认，确认后才写入下方。不直接提交。</p>
      ) : null}
      {turn.status === "done" && canFile && !askShowsDraftHint(turn.judgment) ? (
        <p className="bb-ask-status">可以继续提问，或在下方自己写完再提交。结束在草稿底部。</p>
      ) : null}
      {turn.status === "done" && canSaveKnowledge && turn.answer.trim() ? (
        <div className="bb-ask-actions">
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onSaveKnowledge}>
            存为知识
          </button>
        </div>
      ) : null}
    </article>
  );
}

function WaitingLine({ text }: { text: string }) {
  const started = useRef(Date.now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((Date.now() - started.current) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p className="bb-ask-status bb-ask-wait">
      <span className="bb-ask-ink" aria-hidden="true" />
      <span className="bb-ask-wait-text">{text}</span>
      {seconds > 0 ? (
        <span className="bb-ask-wait-time" aria-hidden="true">
          {seconds} 秒
        </span>
      ) : null}
    </p>
  );
}

