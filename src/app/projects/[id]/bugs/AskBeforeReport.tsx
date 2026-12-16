"use client";

import { useEffect, useId, useRef, useState } from "react";
import { bugBodyUntouched } from "@/lib/bug-body";
import {
  answerPieces,
  ASK_SUMMARIZE_QUESTION,
  askContinueLabel,
  askEndLabel,
  askFillIsPrimary,
  askFillLabel,
  askShowsDraftHint,
  askSummarizeLabel,
  explainAskFailure,
  fillBugDraft,
  isAskSummarizeQuestion,
  judgmentLabel,
  type AskJudgment,
  type AskStatus,
} from "@/lib/ask-core";
import type { Priority } from "@/lib/types";
import { IconMessage } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { filesFromClipboard, pickAskPictures } from "@/lib/ask-paste";
import { joinAskSpeech, speechSupported, startLiveSpeech } from "@/components/live-speech";
import type { PendingFile } from "@/components/AttachmentComposer";
import { ImageLightbox } from "@/components/ImageLightbox";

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
}) {
  const labelId = useId();
  const questionRef = useRef<HTMLTextAreaElement>(null);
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
  const pastedRef = useRef(pasted);
  pastedRef.current = pasted;
  const speechRef = useRef<ReturnType<typeof startLiveSpeech>>(null);
  const speechBaseRef = useRef("");
  const speechPartialRef = useRef("");
  const hearingRef = useRef(false);
  const liveId = [...turns].reverse().find((turn) => turn.status === "streaming")?.id ?? 0;

  useEffect(() => {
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
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(key) : "";
    const resumeId = saved && /^[A-Za-z0-9_-]{8,64}$/.test(saved) ? saved : "";
    if (!resumeId) {
      const id = newThreadId();
      setThreadId(id);
      window.localStorage.setItem(key, id);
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
            setHint("上次提问还在对照代码，可先去做别的；答完会留在这里，再打开就能看。");
          } else if (last?.status === "done") {
            setHint("已恢复上次问答（含你离开期间答完的内容）。可继续提问、报障总结，或点「明确了去报障」。");
          } else {
            setHint("已恢复上次问答。可继续提问、报障总结，或点「明确了去报障」。");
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
  }, [projectId, frame]);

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
        if (data.run.status !== "streaming") source.close();
      } catch {
        // 半包的事件留给下一次
      }
    };
    return () => source.close();
  }, [liveId, projectId]);

  const streaming = liveId !== 0;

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
    if (hearingRef.current) stopHearing();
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
    if (!onFill) return;
    const next = fillBugDraft({
      question: isAskSummarizeQuestion(run.question) ? "（报障总结）" : run.question,
      answer: run.answer,
      title,
      body,
      bodyUntouched: bugBodyUntouched(body),
    });
    onFill(next);
    const rank = next.priority ? next.priority.toUpperCase() : "";
    const head = rank
      ? `已写入下方标题、描述，优先级选了 ${rank}。请改完后再自己点提交报障。`
      : "已写入下方标题和描述。请改完后再自己点提交报障。";
    setHint(next.attachment ? `${head}附件：${next.attachment}` : head);
  }

  function continueAsk() {
    setHint("接着写下一问。查代码可能要几分钟，关掉页面再打开也能续上同一段问答。");
    questionRef.current?.focus();
  }

  function summarizeAsk() {
    setHint("正在根据整段问答整理报障建议。完成后可点「明确了去报障」写入下方，再自己提交。");
    void ask(ASK_SUMMARIZE_QUESTION, false);
  }

  function endAsk() {
    if (hearingRef.current) stopHearing();
    const id = newThreadId();
    setThreadId(id);
    setTurns([]);
    setQuestion("");
    setHint("这段提问已结束。再提问会开一段新的。");
    setFormError("");
    speechBaseRef.current = "";
    speechPartialRef.current = "";
    if (frame === "file") {
      window.localStorage.setItem(threadStorageKey(projectId, frame), id);
    }
    questionRef.current?.focus();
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
            先确认现在能不能做。只回答、只读代码，不改功能，也不替你提交。答完可用继续提问、报障总结、明确了去报障或结束提问。没点提交报障前，不会进待产品经理确认。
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
                  onStop={() => void stop(turn)}
                  onRefresh={() => void ask(turn.question, true)}
                />
              );
            }
            const label = judgmentLabel(turn.judgment);
            return (
              <details key={turn.id} className="bb-ask-earlier">
                <summary>{turn.question}</summary>
                {turn.answer ? <AnswerText text={turn.answer} repoUrl={repoUrl} branch={branch} /> : null}
                {label ? <span className={`bb-ask-judge is-${turn.judgment}`}>{label}</span> : null}
                {turn.error ? <p className="bb-error">{explainAskFailure(turn.error)}</p> : null}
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
          {latestDone && onFill ? (
            <button
              type="button"
              className="bb-btn bb-btn-secondary"
              onClick={summarizeAsk}
              disabled={sending}
            >
              {askSummarizeLabel()}
            </button>
          ) : null}
          {latestDone && onFill ? (
            <button
              type="button"
              className={askFillIsPrimary(latestDone.judgment) ? "bb-btn" : "bb-btn bb-btn-secondary"}
              onClick={() => fill(latestDone)}
              disabled={sending}
            >
              {askFillLabel(latestDone.judgment)}
            </button>
          ) : null}
          <button type="button" className="bb-btn bb-btn-ghost" onClick={endAsk} disabled={sending}>
            {askEndLabel()}
          </button>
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
          disabled={sending || streaming || restoring}
          aria-describedby={hearing ? `${labelId}-hearing` : undefined}
          onChange={(event) => {
            const next = event.target.value;
            if (hearingRef.current) {
              speechBaseRef.current = next;
              speechPartialRef.current = "";
            }
            setQuestion(next);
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
              : "Enter 发送，Shift+Enter 换行。查代码可能要几分钟；关掉再开，问答和草稿都能续上。最多贴 4 张截图。"}
          </p>
        </div>
      </div>
      {hint ? <p className="bb-ask-hint">{hint}</p> : null}
      {formError ? <p className="bb-error">{formError}</p> : null}
    </section>
  );
}

function AskTurn({
  turn,
  repoUrl,
  branch,
  canFile,
  onStop,
  onRefresh,
}: {
  turn: AskRun;
  repoUrl: string;
  branch: string;
  canFile: boolean;
  onStop: () => void;
  onRefresh: () => void;
}) {
  const label = judgmentLabel(turn.judgment);
  return (
    <article className="bb-ask-turn" aria-live="polite">
      <p className="bb-ask-q">
        <span>问</span>
        {turn.question}
      </p>
      {turn.status === "streaming" && !turn.answer ? (
        <WaitingLine text={turn.statusLine || "正在准备回答"} />
      ) : null}
      {turn.status === "streaming" && turn.answer && turn.statusLine ? (
        <p className="bb-ask-status">{turn.statusLine}</p>
      ) : null}
      {turn.answer ? <AnswerText text={turn.answer} repoUrl={repoUrl} branch={branch} /> : null}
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
      {turn.status === "streaming" ? (
        <div className="bb-ask-actions">
          <button type="button" className="bb-btn bb-btn-ghost" onClick={onStop}>
            停止
          </button>
        </div>
      ) : null}
      {turn.status === "streaming" && canFile ? (
        <p className="bb-ask-status">答完后可用「继续提问」「报障总结」「明确了去报障」或「结束提问」。</p>
      ) : null}
      {turn.status === "done" && canFile && isAskSummarizeQuestion(turn.question) ? (
        <p className="bb-ask-status">总结已出。点「明确了去报障」写入下方表单，不直接提交；改完后再自己点提交报障。</p>
      ) : null}
      {turn.status === "done" &&
      canFile &&
      !isAskSummarizeQuestion(turn.question) &&
      askShowsDraftHint(turn.judgment) ? (
        <p className="bb-ask-status">
          可先点「报障总结」整理整段问答，再点「明确了去报障」写入下方；也可直接写入。都不直接提交。
        </p>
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

function AnswerText({ text, repoUrl, branch }: { text: string; repoUrl: string; branch: string }) {
  return (
    <p className="bb-ask-answer">
      {answerPieces(text, repoUrl, branch).map((piece, index) =>
        piece.href ? (
          <a key={index} className="bb-ask-link" href={piece.href} target="_blank" rel="noreferrer">
            {piece.text}
          </a>
        ) : (
          <span key={index}>{piece.text}</span>
        )
      )}
    </p>
  );
}
