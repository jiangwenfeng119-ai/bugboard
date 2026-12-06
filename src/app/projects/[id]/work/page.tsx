import { Children, type ReactNode } from "react";
import Link from "next/link";
import { IconBan, IconCheck, IconClock, IconMessage, IconWrench } from "@/components/Icons";
import { HoverTip } from "@/components/HoverTip";
import { StatusBadge } from "@/components/StatusBadge";
import { getProject } from "@/lib/services";
import { requireUser } from "@/lib/session-guard";
import { formatDateTime, formatDateTimeShort } from "@/lib/time";
import { bugDetailHref } from "@/lib/bug-return";
import { loadProjectWork, type WorkAsk, type WorkBug } from "@/lib/work-board";
import type { HandbookDecision } from "@/lib/handbook-text";
import { NewBugPanel } from "../bugs/NewBugPanel";

export const dynamic = "force-dynamic";

export default async function ProjectWorkPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const projectId = Number(id);
  const project = getProject(identity, projectId);
  const work = loadProjectWork(identity, projectId);

  return (
    <div className="bb-work">
      <div className="bb-bugs-toolbar bb-work-toolbar">
        <p className="bb-muted bb-prompt-lead">
          左栏是该修和待确认，右栏是产品决定和最近的判断。可在本页右上角新建报障；要筛选或看全部单，去「报障」。
        </p>
        <div className="bb-bugs-actions">
          <NewBugPanel
            projectId={project.id}
            repoUrl={project.github_url}
            branch={project.default_branch}
          />
        </div>
      </div>
      <div className="bb-work-board">
        <div className="bb-card bb-work-sheet bb-work-rail">
          <Lane id="work-fix" title="该修" icon={<IconWrench size={16} />} empty="现在没有要修的报障。" bugColumns>
            {work.fix.map((bug) => (
              <BugRow key={bug.id} bug={bug} />
            ))}
          </Lane>
          <Lane id="work-confirm" title="待确认" icon={<IconClock size={16} />} empty="现在没有等确认的报障。" bugColumns>
            {work.confirm.map((bug) => (
              <BugRow key={bug.id} bug={bug} />
            ))}
          </Lane>
        </div>
        <div className="bb-card bb-work-sheet bb-work-rail">
          <Lane id="work-product" title="该请产品经理" icon={<IconMessage size={16} />} empty="现在没有在等产品经理的单。" bugColumns>
            {work.product.map((bug) => (
              <BugRow key={bug.id} bug={bug} />
            ))}
          </Lane>
          <Lane id="work-exists" title="已经有了" icon={<IconCheck size={16} />} tone="memory" empty="最近没有判断为已经有了的提问。">
            {work.exists.map((ask) => (
              <AskRow key={`${ask.created_at}-${ask.question}`} ask={ask} />
            ))}
          </Lane>
          <Lane id="work-declined" title="已经决定不做" icon={<IconBan size={16} />} tone="memory" empty="还没有决定不做。">
            {work.declined.map((decision) => (
              <DecisionRow key={decision.id} decision={decision} />
            ))}
          </Lane>
        </div>
      </div>
    </div>
  );
}

function Lane({
  id,
  title,
  icon,
  empty,
  tone = "action",
  bugColumns = false,
  children,
}: {
  id: string;
  title: string;
  icon: ReactNode;
  empty: string;
  tone?: "action" | "memory";
  bugColumns?: boolean;
  children: ReactNode;
}) {
  const items = Children.toArray(children);
  return (
    <section className={`bb-work-lane is-${tone}`} aria-labelledby={id}>
      <h2 id={id}>
        <span className="bb-title-with-icon">
          <span className="bb-title-icon is-sm" aria-hidden>
            {icon}
          </span>
          <span className="bb-title-text">{title}</span>
        </span>
        {items.length > 0 ? <span className="bb-work-count">{items.length}</span> : null}
      </h2>
      {items.length === 0 ? (
        <p className="bb-work-empty">{empty}</p>
      ) : (
        <ul className="bb-work-list">
          {bugColumns ? (
            <li className="bb-work-head">
              <span className="bb-work-reporter">提报人</span>
              <span className="bb-work-submitted">提交的时间</span>
            </li>
          ) : null}
          {items}
        </ul>
      )}
    </section>
  );
}

function BugRow({ bug }: { bug: WorkBug }) {
  const created = formatDateTimeShort(bug.created_at);
  const createdFull = formatDateTime(bug.created_at);
  return (
    <li>
      <Link className="bb-work-row" href={bugDetailHref(bug.id, "work")}>
        <span className="bb-bug-id">{bug.public_id}</span>
        <span className="bb-work-copy">
          <span className="bb-work-title">
            <HoverTip text={bug.title}>{bug.title}</HoverTip>
          </span>
        </span>
        <span className="bb-work-reporter">
          <HoverTip text={bug.reporter_label}>{bug.reporter_label}</HoverTip>
        </span>
        <span className="bb-work-submitted">
          <HoverTip text={createdFull} always>
            <time dateTime={bug.created_at}>{created}</time>
          </HoverTip>
        </span>
        <StatusBadge status={bug.status} />
      </Link>
    </li>
  );
}

function AskRow({ ask }: { ask: WorkAsk }) {
  const answer = ask.answer
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return (
    <li className="bb-work-note">
      <p className="bb-work-title">{ask.question}</p>
      {answer ? <p className="bb-work-answer">{answer}</p> : null}
      <p className="bb-work-time">{formatDateTimeShort(ask.created_at)}</p>
    </li>
  );
}

function DecisionRow({ decision }: { decision: HandbookDecision }) {
  const body = (
    <>
      <span className="bb-bug-id">{decision.public_id}</span>
      <span className="bb-work-copy">
        <span className="bb-work-title">{decision.title}</span>
        {decision.note ? <span className="bb-work-answer">{decision.note}</span> : null}
      </span>
    </>
  );
  return (
    <li>
      {decision.bug_id ? (
        <Link className="bb-work-row" href={bugDetailHref(decision.bug_id, "work")}>
          {body}
        </Link>
      ) : (
        <div className="bb-work-row">{body}</div>
      )}
    </li>
  );
}
