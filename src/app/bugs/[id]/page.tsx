import fs from "fs";
import path from "path";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { PriorityMark } from "@/components/PriorityMark";
import { SectionTitle } from "@/components/SectionTitle";
import {
  IconArrowRight,
  IconBell,
  IconClock,
  IconCode,
  IconEye,
  IconMessage,
  IconPencil,
} from "@/components/Icons";
import { listLandedAsk } from "@/lib/ask-draft";
import { roleDisplayName } from "@/lib/account-roles";
import { canEnterAdmin, hasPermission, isProjectAdmin } from "@/lib/permissions";
import { requireUser } from "@/lib/session-guard";
import { formatDateTime, formatDateTimeShort } from "@/lib/time";
import {
  bugActions,
  canAddSupplement,
  getAttachments,
  getBug,
  getBugEvents,
  getBugHandlerLabel,
  getProject,
  listProjects,
  listSeeAlso,
  resolveActorLabel,
} from "@/lib/services";
import { WakeBugButton } from "@/components/AgentDispatch";
import { agentBrief } from "@/lib/agent-brief";
import { annotateDispatchHistory } from "@/lib/dispatch-history";
import { bugAwaitingAgent, listDispatchesForBug, projectWakeEnabled } from "@/lib/dispatch";
import { AskBeforeReport } from "@/app/projects/[id]/bugs/AskBeforeReport";
import { BugActions, PriorityEditor } from "./BugActions";
import {
  bugPageActions,
  productAgentHold,
  productWaitCopy,
  retestNoteFromEvents,
  statusEventTitle,
} from "./bug-page-actions";
import { AcceptanceSteps } from "./AcceptanceSteps";
import { SeeAlso } from "./SeeAlso";
import { listAcceptanceSteps } from "@/lib/test-handbook";
import { ProjectSwitcher } from "@/app/projects/[id]/ProjectSwitcher";
import { Prose } from "@/components/Prose";
import { ImageLightbox } from "@/components/ImageLightbox";
import { bugListQueryFromUnknown } from "@/lib/bug-list-query";
import {
  bugReturnCrumbLabel,
  bugReturnHref,
  parseBugReturnSource,
} from "@/lib/bug-return";
import { absoluteAttachmentPath } from "@/lib/uploads";
import { extractDocx } from "../../../../mcp/docx";
import type { AttachmentRow, BugRow } from "@/lib/types";

export const dynamic = "force-dynamic";

function readList(raw: string) {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

type MediaKind = "image" | "video" | "audio" | "file";

function mediaKind(file: { filename: string; mime: string }): MediaKind {
  const mime = file.mime.toLowerCase();
  const name = file.filename.toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|gif|webp)$/.test(name)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|webm|mov)$/.test(name)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|wav|ogg|m4a)$/.test(name)) return "audio";
  return "file";
}

function hashedName(filename: string) {
  return /^[a-f0-9]{16,}(\.[a-z0-9]+)?$/i.test(filename);
}

function attachmentLabel(file: { filename: string; mime: string }, kind: MediaKind) {
  if (!hashedName(file.filename)) return file.filename;
  if (kind === "image") return "打开原图";
  if (kind === "video") return "下载视频";
  if (kind === "audio") return "下载音频";
  return "下载附件";
}

const PREVIEW_CHARS = 4000;

function attachmentPreview(file: AttachmentRow) {
  const ext = path.extname(file.filename).toLowerCase();
  if (ext !== ".docx" && ext !== ".txt" && ext !== ".md") return null;
  if (file.size > 2_000_000) return null;
  try {
    const buf = fs.readFileSync(absoluteAttachmentPath(file.storage_path));
    const text = ext === ".docx" ? extractDocx(buf).text : buf.toString("utf8");
    const trimmed = text.trim();
    if (!trimmed) return null;
    return {
      text: trimmed.slice(0, PREVIEW_CHARS),
      truncated: trimmed.length > PREVIEW_CHARS,
    };
  } catch {
    return null;
  }
}

function numberedLabel(file: AttachmentRow, files: AttachmentRow[]) {
  const kind = mediaKind(file);
  const base = attachmentLabel(file, kind);
  if (!hashedName(file.filename)) return base;
  const same = files.filter(
    (item) => mediaKind(item) === kind && hashedName(item.filename)
  );
  if (same.length < 2) return base;
  return `${base} ${same.findIndex((item) => item.id === file.id) + 1}`;
}

function AttachmentItem({
  file,
  files,
  presentation = "thumb",
}: {
  file: AttachmentRow;
  files: AttachmentRow[];
  presentation?: "thumb" | "plate";
}) {
  const kind = mediaKind(file);
  const href = `/api/attachments/${file.id}`;
  const label = numberedLabel(file, files);
  const preview = kind === "file" ? attachmentPreview(file) : null;
  const kb = Math.max(1, Math.round(file.size / 1024));
  if (kind === "image" && presentation === "plate") {
    const alt = hashedName(file.filename) ? label : file.filename;
    return (
      <li className="is-plate">
        <ImageLightbox className="bb-evidence-img" src={href} alt={alt} />
      </li>
    );
  }
  if (kind === "image") {
    const alt = hashedName(file.filename) ? label : file.filename;
    return (
      <li className="is-image">
        <ImageLightbox className="bb-shot" src={href} alt={alt} />
        <a
          className="bb-shot-meta"
          href={href}
          target="_blank"
          rel="noreferrer"
          title={`${label} · ${kb} KB`}
        >
          原图
        </a>
      </li>
    );
  }
  return (
    <li>
      {kind === "video" ? (
        <video className="bb-evidence-video" controls preload="metadata" src={href} />
      ) : null}
      {kind === "audio" ? (
        <audio className="bb-evidence-audio" controls preload="metadata" src={href} />
      ) : null}
      {preview ? (
        <>
          <pre className="bb-attachment-text">{preview.text}</pre>
          {preview.truncated ? (
            <p className="bb-muted">只显示前 {PREVIEW_CHARS} 字，完整内容请下载。</p>
          ) : null}
        </>
      ) : null}
      <a href={href} target="_blank" rel="noreferrer">
        {label}
      </a>{" "}
      <span className="bb-muted">({kb} KB)</span>
    </li>
  );
}

function bugHasEvidence(bug: BugRow) {
  const steps = readList(bug.steps_json || "[]");
  return Boolean(
    bug.quote ||
      steps.length ||
      bug.source_url ||
      bug.evidence_sec != null ||
      bug.capture_session_id ||
      (bug.confidence === "low" && bug.open_question)
  );
}

function EvidenceBlock({ bug }: { bug: BugRow }) {
  const steps = readList(bug.steps_json || "[]");
  if (!bugHasEvidence(bug)) return null;
  return (
    <div className="bb-bug-evidence">
      <p className="bb-label">证据</p>
      {bug.confidence === "low" && bug.open_question ? (
        <p className="bb-cap-question">{bug.open_question}</p>
      ) : null}
      {bug.quote ? <p>{bug.quote}</p> : null}
      {bug.evidence_sec != null ? (
        <p className="bb-muted">录像时间点 {bug.evidence_sec}s</p>
      ) : null}
      {bug.source_url ? (
        <p>
          <a href={bug.source_url} target="_blank" rel="noreferrer">
            {bug.source_url}
          </a>
        </p>
      ) : null}
      {steps.length ? (
        <ol>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {bug.capture_session_id ? (
        <p className="bb-muted">
          <Link href={`/projects/${bug.project_id}/captures/${bug.capture_session_id}`}>来自走查</Link>
        </p>
      ) : null}
    </div>
  );
}

export default async function BugDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string; from?: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const listQuery = bugListQueryFromUnknown(sp.back);
  const returnSource = parseBugReturnSource(sp.from);
  const bug = getBug(identity, Number(id));
  const project = getProject(identity, bug.project_id);
  const returnTo = returnSource ? bugReturnHref(returnSource, project.id) : "";
  const crumbHref = returnTo
    ? returnTo
    : `/projects/${project.id}/bugs${listQuery ? `?${listQuery}` : ""}`;
  const crumbLabel = returnSource
    ? returnSource === "inbox"
      ? bugReturnCrumbLabel(returnSource)
      : `${project.name} / ${bugReturnCrumbLabel(returnSource)}`
    : `${project.name} / 报障`;
  const projects = listProjects(identity);
  const events = getBugEvents(identity, bug.id);
  const attachments = getAttachments("bug", bug.id);
  const actions = bugPageActions(bugActions(identity, bug));
  const canSupplement = canAddSupplement(identity, bug);
  const canHandleBugs =
    isProjectAdmin(identity, bug.project_id) ||
    hasPermission(identity, "bugs.accept") ||
    hasPermission(identity, "bugs.invalid") ||
    hasPermission(identity, "bugs.product");
  const canWake = hasPermission(identity, "dispatch.configure");
  const dispatchHistory = annotateDispatchHistory(listDispatchesForBug(bug.id), events);
  const dispatchLatest = dispatchHistory[0] ?? null;
  const wakeEnabled = canWake && projectWakeEnabled(bug.project_id);
  const showWakePanel = wakeEnabled || dispatchHistory.length > 0;
  const brief = agentBrief({
    status: bug.status,
    productManager: project.product_manager,
    reporterName: resolveActorLabel(bug.reporter_type, bug.reporter_id),
    dispatch: dispatchLatest
      ? { status: dispatchLatest.status, detail: dispatchLatest.detail }
      : null,
    events,
  });
  const acceptance =
    actions.includes("confirm_fix") ? listAcceptanceSteps(identity, bug.project_id) : [];
  const reporterName = resolveActorLabel(bug.reporter_type, bug.reporter_id);
  const handlerName = getBugHandlerLabel(bug) || "—";
  const images = attachments.filter((file) => mediaKind(file) === "image");
  const otherFiles = attachments.filter((file) => mediaKind(file) !== "image");
  const hasBody = bug.body.trim().length > 0;
  const reportIsEmpty =
    !hasBody && images.length === 0 && otherFiles.length === 0 && !bugHasEvidence(bug);

  return (
    <AppShell
      username={identity.username}
      role={identity.role}
      roleName={roleDisplayName(identity.role)}
      canEnterAdmin={canEnterAdmin(identity)}
      projectSwitcher={
        <ProjectSwitcher
          currentId={project.id}
          projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        />
      }
    >
      <Link href={crumbHref} className="bb-crumb">
        ← {crumbLabel}
      </Link>

      <header className="bb-bug-head">
        <div className="bb-bug-title">
          <div className="bb-bug-title-marks">
            <PriorityMark priority={bug.priority} />
            <StatusBadge status={bug.status} />
          </div>
          <h1>{bug.title}</h1>
        </div>
        <dl className="bb-bug-facts">
          <div>
            <dt>编号</dt>
            <dd>
              <span className="bb-bug-id">{bug.public_id}</span>
            </dd>
          </div>
          <div>
            <dt>提交人</dt>
            <dd>{reporterName}</dd>
          </div>
          <div>
            <dt>处理人</dt>
            <dd>{handlerName}</dd>
          </div>
          <div>
            <dt>创建</dt>
            <dd>
              <time dateTime={bug.created_at} title={formatDateTime(bug.created_at)}>
                {formatDateTimeShort(bug.created_at)}
              </time>
            </dd>
          </div>
          <div>
            <dt>更新</dt>
            <dd>
              <time dateTime={bug.updated_at} title={formatDateTime(bug.updated_at)}>
                {formatDateTimeShort(bug.updated_at)}
              </time>
            </dd>
          </div>
          {canHandleBugs ? (
            <div className="is-edit">
              <dt id="bug-priority-label">优先级</dt>
              <dd>
                <PriorityEditor
                  bugId={bug.id}
                  currentPriority={bug.priority}
                  labelledBy="bug-priority-label"
                />
              </dd>
            </div>
          ) : null}
        </dl>
      </header>

      <div className="bb-bug-layout">
        <div className="bb-bug-rail">
          <section className="bb-card bb-section-card bb-bug-now" aria-labelledby="bug-now-title">
            <SectionTitle id="bug-now-title" icon={<IconArrowRight size={16} />}>
              下一步
            </SectionTitle>
            <BugActions
              bugId={bug.id}
              status={bug.status}
              actions={actions}
              canSupplement={canSupplement}
              waitCopy={bug.status === "needs_product" ? productWaitCopy(project.product_manager) : ""}
              retestNote={bug.status === "awaiting_confirm" ? retestNoteFromEvents(events) : ""}
              brief={brief}
              returnTo={returnTo}
            />
            {acceptance.length > 0 ? <AcceptanceSteps projectId={project.id} steps={acceptance} /> : null}
          </section>

          <aside className="bb-bug-aside">
            <div className="bb-card bb-section-card">
              <SectionTitle icon={<IconEye size={16} />}>先看这张</SectionTitle>
              <SeeAlso bugId={bug.id} items={listSeeAlso(identity, bug.id)} />
            </div>
            {showWakePanel ? (
              <div className="bb-card bb-section-card">
                <SectionTitle icon={<IconBell size={16} />}>分派去修理</SectionTitle>
                <WakeBugButton
                  bugId={bug.id}
                  canWake={wakeEnabled && bugAwaitingAgent(bug)}
                  hold={
                    bug.status === "needs_product" ? productAgentHold() : ""
                  }
                  initial={dispatchHistory}
                />
              </div>
            ) : null}
          </aside>
        </div>

        <div className="bb-bug-main">
          <article className="bb-card bb-section-card bb-bug-report">
            <SectionTitle icon={<IconPencil size={16} />}>描述</SectionTitle>
            {hasBody ? <Prose text={bug.body} /> : null}
            {reportIsEmpty ? <p className="bb-muted bb-bug-idle">（无描述）</p> : null}
            {images.length > 0 ? (
              <ul className={images.length === 1 ? "bb-bug-gallery is-single" : "bb-bug-gallery"}>
                {images.map((file) => (
                  <AttachmentItem key={file.id} file={file} files={images} presentation="plate" />
                ))}
              </ul>
            ) : null}
            {otherFiles.length > 0 ? (
              <ul className="bb-attachment-list">
                {otherFiles.map((file) => (
                  <AttachmentItem key={file.id} file={file} files={otherFiles} />
                ))}
              </ul>
            ) : null}
            <EvidenceBlock bug={bug} />
          </article>
          <AskTranscript projectId={bug.project_id} threadId={bug.ask_thread_id || ""} />

          <div className="bb-card bb-section-card">
            <SectionTitle icon={<IconClock size={16} />}>状态时间线</SectionTitle>
            <ul className="bb-timeline">
              {events.map((e) => {
                const eventAtt = getAttachments("status_event", e.id);
                const when = formatDateTime(e.created_at);
                const who = e.actor_type === "api_key" ? "Agent" : "用户";
                return (
                  <li key={e.id}>
                    <div className="bb-event-head">
                      <div className="bb-event-status">
                        {e.kind === "supplement" ? (
                          <strong className="bb-event-title">{statusEventTitle(e)}</strong>
                        ) : e.from_status ? (
                          <>
                            <StatusBadge status={e.from_status} />
                            <span className="bb-event-arrow">→</span>
                            <StatusBadge status={e.to_status} />
                          </>
                        ) : (
                          <StatusBadge status={e.to_status} />
                        )}
                      </div>
                      <div className="bb-event-meta">
                        <span className="bb-event-actor">
                          <span className="bb-event-who">{who}</span>
                          <span className="bb-event-name">
                            {resolveActorLabel(e.actor_type, e.actor_id)}
                          </span>
                        </span>
                        <time className="bb-event-time" dateTime={e.created_at} title={when}>
                          {formatDateTimeShort(e.created_at)}
                        </time>
                      </div>
                    </div>
                    {e.note ? <Prose text={e.note} /> : null}
                    {eventAtt.length > 0 ? (
                      <ul className="bb-attachment-list">
                        {eventAtt.map((a) => (
                          <AttachmentItem key={a.id} file={a} files={eventAtt} />
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>

          <details className="bb-bug-fold">
            <summary className="bb-bug-fold-summary">
              <IconCode size={16} />
              <span>对照代码</span>
              <span className="bb-muted">问这张报障落在代码的哪里</span>
              <span className="bb-fold-chevron" aria-hidden="true" />
            </summary>
            <div className="bb-bug-fold-body">
              <AskBeforeReport
                frame="locate"
                projectId={project.id}
                title=""
                body=""
                repoUrl={project.github_url}
                branch={project.default_branch}
                seed={`这个报障对应代码的哪里：${bug.title}`}
                imageIds={images.map((file) => file.id)}
              />
            </div>
          </details>
        </div>
      </div>
      <Link href={crumbHref} className="bb-crumb bb-crumb-end">
        ← {crumbLabel}
      </Link>
    </AppShell>
  );
}

function AskTranscript({ projectId, threadId }: { projectId: number; threadId: string }) {
  const turns = listLandedAsk(projectId, threadId);
  if (!turns.length) return null;
  return (
    <section className="bb-card bb-section-card">
      <SectionTitle icon={<IconMessage size={16} />}>项目问答</SectionTitle>
      <ul className="bb-timeline">
        {turns.map((turn, index) => (
          <li key={`${index}-${turn.question.slice(0, 24)}`}>
            <p>
              <strong>问</strong> {turn.question}
            </p>
            <p>{turn.status === "done" ? turn.answer : "这次没有得到回答"}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
