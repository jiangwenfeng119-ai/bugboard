"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { IconCapture, IconChanges, IconMessage } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import {
  phrasesFromQuote,
  quoteFromPhrases,
  titleFromQuote,
  type PickPiece,
} from "@/lib/capture-pick";

type Draft = {
  id: number;
  title: string;
  body: string;
  quote: string;
  steps: string[];
  evidenceSec: number | null;
  confidence: string;
  question: string;
  status: "draft" | "kept" | "discarded" | "merged";
  mergedIntoId: number | null;
  frameUrl: string | null;
};

type Session = {
  id: number;
  title: string;
  status?: string;
  truncated: boolean;
  videoUrl: string | null;
  organizeStatus?: string;
  organizeDetail?: string;
  drafts: Draft[];
};

type ReviewSnap = {
  drafts: Draft[];
  phrases: Record<number, PickPiece[]>;
  stepPicks: Record<number, PickPiece[]>;
  titleTouched: Record<number, boolean>;
};

const UNHEARD = "没有识别到话";

export function CaptureReview({ projectId, initial }: { projectId: number; initial: Session }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stepFocus = useRef<number | null>(null);
  const [drafts, setDrafts] = useState(initial.drafts);
  const [index, setIndex] = useState(0);
  const [history, setHistory] = useState<ReviewSnap[]>([]);
  const [phrases, setPhrases] = useState<Record<number, PickPiece[]>>({});
  const [stepPicks, setStepPicks] = useState<Record<number, PickPiece[]>>({});
  const [titleTouched, setTitleTouched] = useState<Record<number, boolean>>({});
  const [focusPiece, setFocusPiece] = useState<number | null>(null);
  const [editingPiece, setEditingPiece] = useState<number | null>(null);
  const [editingStep, setEditingStep] = useState<number | null>(null);
  const pieceAnchor = useRef<number | null>(null);
  const editNoted = useRef(false);
  const tempId = useRef(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [organizeStatus, setOrganizeStatus] = useState(initial.organizeStatus || "ready");
  const [organizeDetail, setOrganizeDetail] = useState(initial.organizeDetail || "");
  const [agentDone, setAgentDone] = useState(false);
  const organizing = organizeStatus === "organizing" || organizeStatus === "idle";
  const visible = drafts
    .map((draft, position) => ({ draft, position }))
    .filter((item) => item.draft.status === "draft" || item.draft.status === "kept");
  const current = visible[index]?.draft || visible[0]?.draft;
  const unseen = drafts.filter((draft) => draft.status === "draft").length;
  const keptCount = drafts.filter((draft) => draft.status === "kept").length;
  const currentPlace = current ? visible.findIndex((item) => item.draft.id === current.id) : -1;

  function rowsOf(draft: Draft) {
    return phrases[draft.id] ?? phrasesFromQuote(draft.quote);
  }

  function stepsOf(draft: Draft) {
    return stepPicks[draft.id] ?? draft.steps.map((text) => ({ text, on: true }));
  }

  function titleManual(draft: Draft) {
    if (titleTouched[draft.id]) return true;
    const auto = titleFromQuote(draft.quote);
    return Boolean(draft.title.trim()) && draft.title !== auto;
  }

  function projected(draft: Draft): Draft {
    const quote = quoteFromPhrases(rowsOf(draft));
    const steps = stepsOf(draft)
      .filter((step) => step.on && step.text.trim())
      .map((step) => step.text.trim());
    const clear = draft.question.includes(UNHEARD) && Boolean(quote.trim());
    const question = clear ? "" : draft.question;
    const title = titleManual(draft) ? draft.title : titleFromQuote(quote) || draft.title;
    return {
      ...draft,
      title,
      quote,
      steps,
      question,
      confidence: clear ? "ok" : draft.confidence,
      body: bodyFrom(quote, steps, question),
    };
  }

  function snapshot(): ReviewSnap {
    return { drafts, phrases, stepPicks, titleTouched };
  }

  function remember() {
    setHistory((prev) => [...prev.slice(-30), snapshot()]);
  }

  function patch(id: number, partial: Partial<Draft>) {
    setDrafts((prev) => prev.map((draft) => (draft.id === id ? { ...draft, ...partial } : draft)));
  }

  function putPhrases(id: number, rows: PickPiece[]) {
    setPhrases((prev) => ({ ...prev, [id]: rows }));
  }

  function putSteps(id: number, rows: PickPiece[]) {
    setStepPicks((prev) => ({ ...prev, [id]: rows }));
  }

  function noteEdit() {
    if (editNoted.current) return;
    editNoted.current = true;
    remember();
  }

  function markPhrase(pieceIndex: number, shift: boolean) {
    if (!current) return;
    const rows = rowsOf(current);
    if (shift && pieceAnchor.current != null) {
      remember();
      const start = Math.min(pieceAnchor.current, pieceIndex);
      const end = Math.max(pieceAnchor.current, pieceIndex);
      putPhrases(
        current.id,
        rows.map((row, rowIndex) => (rowIndex >= start && rowIndex <= end ? { ...row, on: true } : row))
      );
      setFocusPiece(pieceIndex);
      return;
    }
    pieceAnchor.current = pieceIndex;
    if (focusPiece !== pieceIndex) {
      setFocusPiece(pieceIndex);
      return;
    }
    remember();
    putPhrases(
      current.id,
      rows.map((row, rowIndex) => (rowIndex === pieceIndex ? { ...row, on: !row.on } : row))
    );
  }

  function splitOff(pieceIndex: number) {
    if (!current || organizing || drafts.length >= 40) return;
    const rows = rowsOf(current);
    const piece = rows[pieceIndex];
    if (!piece?.text.trim() || rows.filter((row) => row.text.trim()).length < 2) return;
    const takenQuote = quoteFromPhrases([{ ...piece, on: true }]);
    if (!takenQuote.trim()) return;
    const remain = rows.filter((_, rowIndex) => rowIndex !== pieceIndex);
    const remainQuote = quoteFromPhrases(remain);
    remember();
    const place = drafts.findIndex((draft) => draft.id === current.id);
    tempId.current -= 1;
    const nextId = tempId.current;
    const remainTitle = titleManual(current) ? current.title : titleFromQuote(remainQuote) || current.title;
    putPhrases(current.id, remain);
    patch(current.id, {
      quote: remainQuote,
      title: remainTitle,
      body: bodyFrom(remainQuote, stepsOf(current).filter((step) => step.on).map((step) => step.text), current.question),
    });
    setDrafts((prev) => {
      const next = [...prev];
      next.splice(place + 1, 0, {
        id: nextId,
        title: titleFromQuote(takenQuote) || piece.text.trim(),
        body: "",
        quote: takenQuote,
        steps: [],
        evidenceSec: current.evidenceSec,
        confidence: current.confidence,
        question: "",
        status: "draft",
        mergedIntoId: null,
        frameUrl: null,
      });
      return next;
    });
    setFocusPiece(null);
    pieceAnchor.current = null;
    setIndex(Math.max(0, currentPlace) + 1);
  }

  function keepOnlyPiece(pieceIndex: number) {
    if (!current) return;
    remember();
    const rows = rowsOf(current);
    putPhrases(
      current.id,
      rows.map((row, rowIndex) => ({
        ...row,
        on: rowIndex === pieceIndex && Boolean(row.text.trim()),
      }))
    );
    pieceAnchor.current = pieceIndex;
    setFocusPiece(pieceIndex);
  }

  function move(delta: number) {
    if (!visible.length) return;
    setIndex((value) => (value + delta + visible.length) % visible.length);
  }

  function focusUnseen(list: Draft[], from: number) {
    const left = list.filter((draft) => draft.status === "draft" || draft.status === "kept");
    const later = left.findIndex((draft, itemIndex) => itemIndex > from && draft.status === "draft");
    if (later >= 0) {
      setIndex(later);
      return;
    }
    const earlier = left.findIndex((draft) => draft.status === "draft");
    if (earlier >= 0) setIndex(earlier);
  }

  function keepOrDrop(status: "kept" | "discarded") {
    if (!current) return;
    const position = visible.findIndex((item) => item.draft.id === current.id);
    if (status === "kept" && current.status === "kept") {
      focusUnseen(drafts, position);
      return;
    }
    const view = projected(current);
    const picked = rowsOf(current).filter((piece) => piece.on && piece.text.trim()).length;
    const spoken = rowsOf(current).filter((piece) => piece.text.trim()).length;
    if (status === "kept" && spoken > 0 && picked === 0 && !titleManual(current)) return;
    if (status === "kept" && !view.title.trim()) return;
    const next = drafts.map((draft) =>
      draft.id === current.id ? { ...view, status, mergedIntoId: null } : draft
    );
    remember();
    setDrafts(next);
    if (status === "discarded") {
      const left = next.filter((draft) => draft.status === "draft" || draft.status === "kept");
      setIndex(Math.min(position, Math.max(0, left.length - 1)));
      return;
    }
    focusUnseen(next, position);
  }

  function canKeep(draft: Draft) {
    const spoken = rowsOf(draft).filter((piece) => piece.text.trim());
    const picked = spoken.filter((piece) => piece.on).length;
    if (spoken.length > 0 && picked === 0 && !titleManual(draft)) return false;
    return Boolean(projected(draft).title.trim());
  }

  function keepRest() {
    if (organizing) return;
    const next = drafts.map((draft) => {
      if (draft.status !== "draft" || !canKeep(draft)) return draft;
      return { ...projected(draft), status: "kept" as const, mergedIntoId: null };
    });
    if (next.every((draft, itemIndex) => draft === drafts[itemIndex])) return;
    remember();
    setDrafts(next);
    const left = next.filter((draft) => draft.status === "draft" || draft.status === "kept");
    const pending = left.findIndex((draft) => draft.status === "draft");
    if (pending >= 0) setIndex(pending);
  }

  function mergeUp() {
    if (!current || currentPlace <= 0) return;
    const previous = visible[currentPlace - 1]?.draft;
    if (!previous) return;
    const prevView = projected(previous);
    const curView = projected(current);
    const quote = [prevView.quote, curView.quote].filter(Boolean).join("\n");
    const steps = [...prevView.steps, ...curView.steps];
    remember();
    setDrafts(
      drafts.map((draft) => {
        if (draft.id === previous.id) {
          return { ...draft, quote, steps, body: bodyFrom(quote, steps, previous.question) };
        }
        if (draft.id === current.id) {
          return { ...draft, status: "merged" as const, mergedIntoId: previous.id };
        }
        return draft;
      })
    );
    setPhrases((prev) => {
      const next = { ...prev };
      delete next[previous.id];
      delete next[current.id];
      return next;
    });
    setStepPicks((prev) => {
      const next = { ...prev };
      delete next[previous.id];
      delete next[current.id];
      return next;
    });
    setIndex(Math.max(0, currentPlace - 1));
  }

  function undo() {
    setHistory((prev) => {
      const last = prev[prev.length - 1];
      if (last) {
        setDrafts(last.drafts);
        setPhrases(last.phrases);
        setStepPicks(last.stepPicks);
        setTitleTouched(last.titleTouched);
      }
      return prev.slice(0, -1);
    });
  }

  function jump() {
    const node = videoRef.current;
    if (!node || !current || current.evidenceSec == null) return;
    node.currentTime = current.evidenceSec;
    void node.play().catch(() => undefined);
  }

  const actions = useRef({ move, keepOrDrop, mergeUp, undo, splitOff, focusPiece });
  actions.current = { move, keepOrDrop, mergeUp, undo, splitOff, focusPiece };

  useEffect(() => {
    document.body.classList.add("bb-review-open");
    return () => document.body.classList.remove("bb-review-open");
  }, []);

  const currentId = current?.id;
  const evidenceAt = current?.evidenceSec;
  useEffect(() => {
    pieceAnchor.current = null;
    setFocusPiece(null);
    setEditingPiece(null);
    setEditingStep(null);
    if (currentId == null) return;
    document.getElementById(`cap-draft-${currentId}`)?.scrollIntoView({ block: "nearest" });
  }, [currentId]);

  useEffect(() => {
    const node = videoRef.current;
    if (!node || evidenceAt == null) return;
    const seek = () => {
      if (Math.abs(node.currentTime - evidenceAt) > 0.2) node.currentTime = evidenceAt;
      node.pause();
    };
    if (node.readyState >= 1) seek();
    else node.addEventListener("loadedmetadata", seek, { once: true });
    return () => node.removeEventListener("loadedmetadata", seek);
  }, [currentId, evidenceAt]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (organizing) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const key = event.key.toLowerCase();
      if (key === "j") actions.current.move(1);
      else if (key === "k") actions.current.move(-1);
      else if (key === "a") actions.current.keepOrDrop("kept");
      else if (key === "x") actions.current.keepOrDrop("discarded");
      else if (key === "m") actions.current.mergeUp();
      else if (key === "s" && actions.current.focusPiece != null) actions.current.splitOff(actions.current.focusPiece);
      else if (key === "z" && !event.metaKey && !event.ctrlKey) actions.current.undo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [organizing]);

  useEffect(() => {
    if (!organizing) return;
    let stopped = false;
    async function pull() {
      const res = await fetch(`/api/projects/${projectId}/captures/${initial.id}`);
      if (!res.ok || stopped) return;
      const data = (await res.json()) as { session?: Session };
      const session = data.session;
      if (!session) return;
      const nextStatus = session.organizeStatus || "ready";
      if (nextStatus === "organizing" || nextStatus === "idle") {
        setOrganizeStatus((prev) => (prev === nextStatus ? prev : nextStatus));
        return;
      }
      setOrganizeStatus(nextStatus);
      setOrganizeDetail(session.organizeDetail || "");
      if (nextStatus === "ready") setAgentDone(true);
      setDrafts(session.drafts);
      setHistory([]);
      setPhrases({});
      setStepPicks({});
      setTitleTouched({});
      setIndex(0);
    }
    const timer = window.setInterval(() => void pull(), 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [organizing, projectId, initial.id]);

  async function skipOrganize() {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/projects/${projectId}/captures/${initial.id}/organize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "skip" }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; session?: Session };
    setBusy(false);
    if (!res.ok || !data.session) {
      setError(data.error || "没有停下来");
      return;
    }
    setOrganizeStatus(data.session.organizeStatus || "skipped");
    setOrganizeDetail(data.session.organizeDetail || "");
  }

  async function finish() {
    if (unseen > 0) {
      setError("每条都要留下或丢掉，才能入库。");
      return;
    }
    const emptied = drafts.find((draft) => {
      if (draft.status !== "kept") return false;
      const spoken = rowsOf(draft).filter((piece) => piece.text.trim()).length;
      const picked = rowsOf(draft).filter((piece) => piece.on && piece.text.trim()).length;
      return spoken > 0 && picked === 0 && !titleManual(draft);
    });
    if (emptied) {
      setError("留下的草稿要留一句话，或自己写标题。");
      return;
    }
    const ready = drafts.map((draft) =>
      draft.status === "discarded" || draft.status === "merged" ? draft : projected(draft)
    );
    if (ready.some((draft) => draft.status === "kept" && !draft.title.trim())) {
      setError("留下的草稿要有标题。");
      return;
    }
    setBusy(true);
    setError("");
    const res = await fetch(`/api/projects/${projectId}/captures/${initial.id}/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        drafts: ready.map((draft) => ({
          id: draft.id,
          title: draft.title,
          body: draft.body,
          quote: draft.quote,
          steps: draft.steps,
          question: draft.question,
          status: draft.status,
          mergedIntoId: draft.mergedIntoId,
          evidenceSec: draft.evidenceSec,
          confidence: draft.confidence,
        })),
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError((data as { error?: string }).error || "没有入库");
      return;
    }
    const bugs = (data as { bugs?: { id: number }[] }).bugs || [];
    router.push(bugs.length === 1 ? `/bugs/${bugs[0].id}` : `/projects/${projectId}/bugs`);
    router.refresh();
  }

  const view = current ? projected(current) : null;
  const phraseRows = current ? rowsOf(current) : [];
  const stepRows = current ? stepsOf(current) : [];
  const phraseTotal = phraseRows.filter((piece) => piece.text.trim()).length;
  const selectedCount = phraseRows.filter((piece) => piece.on && piece.text.trim()).length;
  const keptHere = current?.status === "kept";
  const nothingChecked = Boolean(current) && phraseTotal > 0 && selectedCount === 0 && !titleManual(current);
  const canFinish = !busy && !organizing && unseen === 0;
  const partial = phraseTotal > 1 && selectedCount > 0 && selectedCount < phraseTotal;
  const keepText = keptHere ? "已留下" : partial ? `留下这 ${selectedCount} 句` : "留下";
  const othersUnseen = drafts.filter((draft) => draft.status === "draft" && draft.id !== current?.id).length;
  const note = organizing
    ? "分析还没结束。可以先看草稿，先不要入库。"
    : !current
    ? "没有还要看的草稿。结束之后不会新建报障。"
    : nothingChecked
      ? "先点一句要留下的话，或丢掉整条。"
      : current.status === "draft"
        ? othersUnseen > 0
          ? partial
            ? `这 ${selectedCount} 句会写入报障。看完这条，还有 ${othersUnseen} 条。`
            : `这条留下或丢掉之后，还有 ${othersUnseen} 条。`
          : partial
            ? `这 ${selectedCount} 句会写入报障。留下或丢掉这条，就能入库。`
            : "这条留下或丢掉之后，就能入库。"
        : othersUnseen > 0
          ? `这条会入库。还有 ${othersUnseen} 条没看。`
          : keptCount
            ? `${keptCount} 条会变成报障。`
            : "没有留下的草稿，不会新建报障。";

  return (
    <div className="bb-cap-review">
      <div className="bb-cap-review-head">
        <div>
          <SectionTitle icon={<IconCapture size={16} />}>{initial.title}</SectionTitle>
          <p className="bb-muted">
            J 下一条，K 上一条。
            {initial.truncated ? " 录像接近 50MB，已提前停下。" : ""}
          </p>
        </div>
      </div>
      <div className="bb-cap-organize" role="status">
        <strong className="bb-cap-organize-label">
          {organizeLabel(initial.status, organizeStatus, agentDone)}
        </strong>
        <p>{organizeLine(initial.status, organizeStatus, organizeDetail, agentDone)}</p>
        {organizing ? (
          <button type="button" className="bb-btn bb-btn-secondary" onClick={() => void skipOrganize()} disabled={busy}>
            不等了，用现在的草稿
          </button>
        ) : null}
      </div>
      {!current || !view ? (
        <p className="bb-muted">没有还要看的草稿。结束之后不会新建报障。</p>
      ) : (
        <div className="bb-cap-review-body">
          <ol className="bb-cap-list">
            {visible.map((item, itemIndex) => {
              const itemView = projected(item.draft);
              return (
                <li key={item.draft.id}>
                  <button
                    id={`cap-draft-${item.draft.id}`}
                    type="button"
                    className={`bb-cap-list-btn${item.draft.id === current.id ? " is-on" : ""}`}
                    aria-current={item.draft.id === current.id ? "true" : undefined}
                    onClick={() => setIndex(itemIndex)}
                  >
                    <span className={`bb-cap-state is-${item.draft.status}`}>
                      {item.draft.status === "kept" ? "留下" : "未看"}
                    </span>
                    <span className="bb-cap-list-title">{itemView.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className={`bb-cap-work${initial.videoUrl ? " has-video" : ""}`}>
            {initial.videoUrl ? (
              <div className="bb-cap-video-wrap">
                <video ref={videoRef} className="bb-cap-video" controls src={initial.videoUrl} />
              </div>
            ) : null}
            <div className="bb-cap-editor">
              {current.frameUrl ? (
                <figure className="bb-cap-mark">
                  {/* 圈选截图由服务端签发，笔迹已经画在图上。 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={current.frameUrl} alt="圈住的画面" />
                </figure>
              ) : null}
              <div className="bb-cap-pick-block">
                <div className="bb-cap-pick-bar">
                  <SectionTitle as="h3" icon={<IconMessage size={16} />}>原话</SectionTitle>
                </div>
                <p className="bb-field-hint">
                  点一句就选中，可以拆成下一条。再点一次变灰，这句就不进这张单。按住 Shift 再点，中间一起留下。
                </p>
                <div className="bb-cap-script" role="group" aria-label="原话">
                  {phraseRows.map((piece, pieceIndex) => {
                    const words = spokenWords(piece.text);
                    const mark = spokenMark(piece.text, pieceIndex, phraseRows);
                    return (
                      <span key={`${current.id}-q-${pieceIndex}`} className="bb-cap-script-bit">
                        {editingPiece === pieceIndex ? (
                          <input
                            className="bb-cap-span-edit"
                            value={piece.text}
                            disabled={organizing}
                            aria-label="修改这句"
                            placeholder="写下要留下的现象"
                            autoFocus
                            onChange={(event) => {
                              noteEdit();
                              putPhrases(
                                current.id,
                                phraseRows.map((row, rowIndex) =>
                                  rowIndex === pieceIndex ? { ...row, text: event.target.value, on: true } : row
                                )
                              );
                            }}
                            onBlur={() => setEditingPiece(null)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") event.currentTarget.blur();
                            }}
                          />
                        ) : (
                          <span
                            role="button"
                            tabIndex={organizing ? -1 : 0}
                            className={`bb-cap-span${piece.on ? " is-on" : ""}${focusPiece === pieceIndex ? " is-focus" : ""}`}
                            aria-pressed={piece.on}
                            aria-disabled={organizing || undefined}
                            onClick={(event) => {
                              if (organizing || event.detail > 1) return;
                              markPhrase(pieceIndex, event.shiftKey);
                            }}
                            onDoubleClick={() => {
                              if (!organizing) {
                                editNoted.current = false;
                                setEditingPiece(pieceIndex);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (organizing) return;
                              if (event.key !== "Enter" && event.key !== " ") return;
                              event.preventDefault();
                              markPhrase(pieceIndex, event.shiftKey);
                            }}
                          >
                            {words || "写下要留下的现象"}
                          </span>
                        )}
                        {mark ? <span className={piece.on ? "bb-cap-mark-char" : "bb-cap-mark-char is-off"}>{mark}</span> : null}
                      </span>
                    );
                  })}
                </div>
                {phraseTotal > 1 ? (
                  <div className="bb-cap-script-actions">
                    <button
                      type="button"
                      className="bb-cap-pick-only"
                      disabled={organizing || focusPiece == null || drafts.length >= 40}
                      onClick={() => {
                        if (focusPiece != null) splitOff(focusPiece);
                      }}
                    >
                      拆成下一条
                      <kbd className="bb-kbd">S</kbd>
                    </button>
                    <button
                      type="button"
                      className="bb-cap-pick-only"
                      disabled={organizing || focusPiece == null}
                      onClick={() => {
                        if (focusPiece != null) keepOnlyPiece(focusPiece);
                      }}
                    >
                      只留这句
                    </button>
                    {selectedCount < phraseTotal ? (
                      <button
                        type="button"
                        className="bb-cap-pick-only"
                        disabled={organizing}
                        onClick={() => {
                          remember();
                          putPhrases(
                            current.id,
                            phraseRows.map((piece) => ({ ...piece, on: true }))
                          );
                        }}
                      >
                        全部留下
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <label className="bb-label" htmlFor={`draft-${current.id}`}>
                标题
              </label>
              <input
                id={`draft-${current.id}`}
                className="bb-input"
                value={view.title}
                onChange={(event) => {
                  setTitleTouched((prev) => ({ ...prev, [current.id]: true }));
                  patch(current.id, { title: event.target.value });
                }}
                disabled={organizing}
              />
              {current.question ? (
                <p className={current.question.includes(UNHEARD) ? "bb-muted" : "bb-cap-question"}>
                  {current.question}
                </p>
              ) : null}
              <div className="bb-cap-pick-block">
                <div className="bb-cap-pick-bar">
                  <SectionTitle as="h3" icon={<IconChanges size={16} />}>步骤</SectionTitle>
                </div>
                {stepRows.length ? (
                  <p className="bb-field-hint">点一下就不要这条步骤。双击改字。</p>
                ) : null}
                {stepRows.length ? (
                  <ol className="bb-cap-steps">
                    {stepRows.map((step, stepIndex) => (
                      <li key={`${current.id}-s-${stepIndex}`} className={step.on ? "bb-cap-step" : "bb-cap-step is-off"}>
                        <span className="bb-cap-step-no">{stepIndex + 1}</span>
                        {editingStep === stepIndex ? (
                          <input
                            className="bb-cap-span-edit"
                            value={step.text}
                            disabled={organizing}
                            aria-label="修改步骤"
                            placeholder="这个步骤"
                            autoFocus
                            ref={
                              stepFocus.current === current.id
                                ? (node) => {
                                    if (!node) return;
                                    node.focus();
                                    stepFocus.current = null;
                                  }
                                : undefined
                            }
                            onChange={(event) => {
                              noteEdit();
                              putSteps(
                                current.id,
                                stepRows.map((row, rowIndex) =>
                                  rowIndex === stepIndex ? { ...row, text: event.target.value, on: true } : row
                                )
                              );
                            }}
                            onBlur={() => setEditingStep(null)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") event.currentTarget.blur();
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className="bb-cap-step-text"
                            aria-pressed={step.on}
                            disabled={organizing}
                            onClick={() => {
                              remember();
                              putSteps(
                                current.id,
                                stepRows.map((row, rowIndex) =>
                                  rowIndex === stepIndex ? { ...row, on: !row.on } : row
                                )
                              );
                            }}
                            onDoubleClick={() => {
                              editNoted.current = false;
                              setEditingStep(stepIndex);
                            }}
                          >
                            {step.text.trim() || "这个步骤"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="bb-cap-pick-only"
                          disabled={organizing}
                          onClick={() => {
                            remember();
                            putSteps(
                              current.id,
                              stepRows.filter((_, rowIndex) => rowIndex !== stepIndex)
                            );
                          }}
                        >
                          去掉
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <button
                  type="button"
                  className="bb-btn bb-btn-ghost"
                  disabled={organizing}
                  onClick={() => {
                    remember();
                    editNoted.current = true;
                    stepFocus.current = current.id;
                    const next = stepRows.length;
                    setEditingStep(next);
                    putSteps(current.id, [...stepRows, { text: "", on: true }]);
                  }}
                >
                  加一步
                </button>
              </div>
              {current.evidenceSec != null && initial.videoUrl ? (
                <button type="button" className="bb-btn bb-btn-ghost" onClick={jump}>
                  跳到 {formatClock(current.evidenceSec)}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {error ? <p className="bb-error">{error}</p> : null}
      <div className="bb-cap-dock">
        <div className="bb-cap-dock-main">
          <button
            type="button"
            className={keptHere ? "bb-btn bb-btn-secondary" : "bb-btn"}
            onClick={() => keepOrDrop("kept")}
            disabled={!current || organizing || (!keptHere && nothingChecked)}
          >
            {keepText}
            <kbd className="bb-kbd">A</kbd>
          </button>
          <button
            type="button"
            className="bb-btn bb-btn-danger-quiet"
            onClick={() => keepOrDrop("discarded")}
            disabled={!current || organizing}
          >
            丢掉
            <kbd className="bb-kbd">X</kbd>
          </button>
          <button
            type="button"
            className="bb-btn bb-btn-ghost"
            onClick={mergeUp}
            disabled={!current || currentPlace <= 0 || organizing}
          >
            并进上一条
            <kbd className="bb-kbd">M</kbd>
          </button>
          {unseen > 1 ? (
            <button type="button" className="bb-btn bb-btn-ghost" onClick={keepRest} disabled={organizing}>
              剩下的都留下
            </button>
          ) : null}
        </div>
        <p className="bb-muted">{note}</p>
        <div className="bb-cap-dock-end">
          <button type="button" className="bb-btn bb-btn-ghost" onClick={undo} disabled={!history.length || organizing}>
            撤销
            <kbd className="bb-kbd">Z</kbd>
          </button>
          <button
            type="button"
            className={canFinish ? "bb-btn" : "bb-btn bb-btn-secondary"}
            onClick={() => void finish()}
            disabled={!canFinish}
          >
            {busy ? "入库中…" : unseen === 0 && keptCount === 0 ? "结束，不建报障" : "完成审核"}
          </button>
        </div>
      </div>
    </div>
  );
}

function organizeLabel(sessionStatus: string | undefined, organizeStatus: string, agentDone: boolean) {
  if (sessionStatus === "done") return "已入库";
  if (organizeStatus === "organizing" || organizeStatus === "idle") return "分析中";
  if (organizeStatus === "failed") return "分析未完成";
  if (organizeStatus === "skipped") return "未分析";
  if (agentDone) return "已拆完";
  return "待确认";
}

function organizeLine(
  sessionStatus: string | undefined,
  organizeStatus: string,
  detail: string,
  agentDone: boolean
) {
  if (sessionStatus === "done") return "这次走查已经收成报障。";
  if (organizeStatus === "organizing" || organizeStatus === "idle") {
    return "走查已保存。分析 agent 正在拆成一条一条，完成前先不要入库。";
  }
  if (organizeStatus === "failed") {
    return `走查已保存。分析没有完成。${detail || "可以先确认下面的草稿。"}`;
  }
  if (organizeStatus === "skipped") {
    return `走查已保存。${detail || "没有叫到分析 agent，下面是按停顿切开的草稿。"}`;
  }
  if (agentDone) return "走查已保存。分析 agent 已拆完，请逐条确认。";
  return "走查已保存。请逐条确认，完成审核后才开始做。";
}

function spokenWords(text: string) {
  return text.replace(/[。！？!?；;]+$/u, "");
}

function spokenMark(text: string, index: number, rows: { text: string }[]) {
  const end = text.match(/[。！？!?；;]+$/u)?.[0] ?? "";
  if (end) return end;
  if (index >= rows.length - 1) return "";
  return "，";
}

function bodyFrom(quote: string, steps: string[], question: string) {
  const blocks: string[] = [];
  if (steps.length) {
    blocks.push("## 复现步骤", steps.map((step, index) => `${index + 1}. ${step}`).join("\n"));
  }
  if (question) blocks.push("## 待确认", question);
  if (!blocks.length) return quote;
  return blocks.join("\n\n");
}

function formatClock(total: number) {
  const seconds = Math.max(0, Math.round(total));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
