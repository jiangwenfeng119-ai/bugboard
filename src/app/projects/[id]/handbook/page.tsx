import Link from "next/link";
import { HandbookSection } from "./HandbookSection";
import { getHandbook } from "@/lib/handbook";
import { conclusionLabel } from "@/lib/handbook-text";
import { isAdminRole } from "@/lib/roles";
import { getProject } from "@/lib/services";
import { requireUser } from "@/lib/session-guard";
import { formatDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function HandbookPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const projectId = Number(id);
  getProject(identity, projectId);
  const handbook = getHandbook(projectId);
  const canEdit = isAdminRole(identity.role);

  return (
    <div className="bb-handbook">
      <HandbookSection
        projectId={projectId}
        title="现在怎么用"
        field="usage"
        value={handbook.usage}
        canEdit={canEdit}
      />
      <section className="bb-card bb-section-card">
        <div className="bb-section-head">
          <h2>产品决定</h2>
        </div>
        {handbook.decisions.length === 0 ? (
          <p className="bb-muted">还没有产品决定。点可以做或不做之后会出现在这里。</p>
        ) : (
          handbook.decisions.map((decision) => (
            <article key={decision.id} className="bb-handbook-decision">
              <p className="bb-muted">
                {formatDateTime(decision.created_at)}
                {" · "}
                {conclusionLabel(decision.conclusion)}
                {" · "}
                {decision.actor_label}
              </p>
              <h3>
                {decision.bug_id ? (
                  <Link href={`/bugs/${decision.bug_id}`}>{decision.public_id}</Link>
                ) : (
                  decision.public_id
                )}
                {" "}
                {decision.title}
              </h3>
              {decision.note ? <p>{decision.note}</p> : null}
            </article>
          ))
        )}
      </section>
      <HandbookSection
        projectId={projectId}
        title="给 Agent 的边界"
        field="boundaries"
        value={handbook.boundaries}
        canEdit={canEdit}
      />
      <HandbookSection
        projectId={projectId}
        title="验收与上线"
        field="release_notes"
        value={handbook.release_notes}
        canEdit={canEdit}
      />
    </div>
  );
}
