import { Children, type ReactNode } from "react";
import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import { requireUser } from "@/lib/session-guard";
import { formatDateTimeShort } from "@/lib/time";
import { loadProjectWork, type WorkAsk, type WorkBug } from "@/lib/work-board";
import type { HandbookDecision } from "@/lib/handbook-text";

export const dynamic = "force-dynamic";

export default async function ProjectWorkPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const work = loadProjectWork(identity, Number(id));

  return (
    <div className="bb-work">
      <p className="bb-muted bb-prompt-lead">
        打开项目先看这四栏。要筛选、新建或看全部单，去「报障」。
      </p>
      <div className="bb-work-grid">
        <Lane title="该修" empty="现在没有要修的报障。">
          {work.fix.map((bug) => (
            <BugRow key={bug.id} bug={bug} />
          ))}
        </Lane>
        <Lane title="该请产品经理" empty="现在没有在等产品经理的单。">
          {work.product.map((bug) => (
            <BugRow key={bug.id} bug={bug} />
          ))}
        </Lane>
        <Lane title="已经有了" empty="最近没有判断为已经有了的提问。">
          {work.exists.map((ask) => (
            <AskRow key={`${ask.created_at}-${ask.question}`} ask={ask} />
          ))}
        </Lane>
        <Lane title="已经决定不做" empty="还没有决定不做。">
          {work.declined.map((decision) => (
            <DecisionRow key={decision.id} decision={decision} />
          ))}
        </Lane>
      </div>
    </div>
  );
}

function Lane({
  title,
  empty,
  children,
}: {
  title: string;
  empty: string;
  children: ReactNode;
}) {
  const items = Children.toArray(children);
  return (
    <section className="bb-card bb-section-card">
      <h2>{title}</h2>
      {items.length === 0 ? (
        <p className="bb-muted" style={{ margin: 0 }}>
          {empty}
        </p>
      ) : (
        <ul className="bb-work-list">{items}</ul>
      )}
    </section>
  );
}

function BugRow({ bug }: { bug: WorkBug }) {
  return (
    <li className="bb-work-item">
      <Link href={`/bugs/${bug.id}`}>
        <span className="bb-bug-id">{bug.public_id}</span>
        {bug.title}
      </Link>
      <StatusBadge status={bug.status} />
    </li>
  );
}

function AskRow({ ask }: { ask: WorkAsk }) {
  const answer = ask.answer.trim().replace(/\s+/g, " ").slice(0, 120);
  return (
    <li className="bb-work-item">
      <p>{ask.question}</p>
      {answer ? <p className="bb-muted">{answer}</p> : null}
      <p className="bb-muted">{formatDateTimeShort(ask.created_at)}</p>
    </li>
  );
}

function DecisionRow({ decision }: { decision: HandbookDecision }) {
  const label = (
    <>
      <span className="bb-bug-id">{decision.public_id}</span>
      {decision.title}
    </>
  );
  return (
    <li className="bb-work-item">
      {decision.bug_id ? <Link href={`/bugs/${decision.bug_id}`}>{label}</Link> : <p>{label}</p>}
      {decision.note ? <p className="bb-muted">{decision.note}</p> : null}
    </li>
  );
}
