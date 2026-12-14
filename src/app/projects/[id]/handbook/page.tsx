import Link from "next/link";
import { IconBook, IconCircleCheck, IconMap, IconNodes, IconSearch, IconShield, IconStamp } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { HandbookSection } from "./HandbookSection";
import { getHandbook } from "@/lib/handbook";
import { conclusionLabel } from "@/lib/handbook-text";
import { hasPermission } from "@/lib/permissions";
import { getProject } from "@/lib/services";
import { requireUser } from "@/lib/session-guard";
import { formatDateTime } from "@/lib/time";
import { listAskGaps, readFeatureMap } from "@/lib/ask-store";
import { readCodeGraph } from "@/lib/code-graph-store";
import { FeatureMapBody } from "./FeatureMapBody";
import { RefreshFeatureMap } from "./RefreshFeatureMap";
import { RefreshCodeGraph } from "./RefreshCodeGraph";

export const dynamic = "force-dynamic";

export default async function HandbookPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const projectId = Number(id);
  const project = getProject(identity, projectId);
  const handbook = getHandbook(projectId);
  const canEdit = hasPermission(identity, "handbook.edit");
  const featureMap = readFeatureMap(identity, projectId);
  const codeGraph = readCodeGraph(identity, projectId);
  const gaps = listAskGaps(identity, projectId);

  return (
    <div className="bb-handbook">
      <HandbookSection
        projectId={projectId}
        title="现在怎么用"
        icon={<IconBook size={16} />}
        field="usage"
        value={handbook.usage}
        canEdit={canEdit}
      />
      <section className="bb-card bb-section-card">
        <div className="bb-section-head">
          <SectionTitle icon={<IconStamp size={16} />}>产品决定</SectionTitle>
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
                  <Link href={`/bugs/${decision.bug_id}`} prefetch={false}>{decision.public_id}</Link>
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
        icon={<IconShield size={16} />}
        field="boundaries"
        value={handbook.boundaries}
        canEdit={canEdit}
      />
      <HandbookSection
        projectId={projectId}
        title="验收与上线"
        icon={<IconCircleCheck size={16} />}
        field="release_notes"
        value={handbook.release_notes}
        canEdit={canEdit}
      />

      <section className="bb-card bb-section-card">
        <div className="bb-section-head">
          <SectionTitle icon={<IconMap size={16} />}>功能地图</SectionTitle>
          <RefreshFeatureMap projectId={projectId} />
        </div>
        {featureMap ? (
          <FeatureMapBody
            body={featureMap.body}
            githubUrl={project.github_url}
            branch={project.default_branch}
          />
        ) : (
          <p className="bb-muted">还没有。更新之后，这里按当前默认分支列出模块和入口。</p>
        )}
      </section>

      <section className="bb-card bb-section-card">
        <div className="bb-section-head">
          <SectionTitle icon={<IconNodes size={16} />}>代码图谱</SectionTitle>
          <RefreshCodeGraph projectId={projectId} />
        </div>
        {codeGraph ? (
          <>
            <p className="bb-muted">
              基于 {codeGraph.sha.slice(0, 8)}
              {codeGraph.nodes > 0 ? ` · ${codeGraph.nodes} 个节点 · ${codeGraph.edges} 条边` : ""}
              {codeGraph.mirrorSha && codeGraph.mirrorSha !== codeGraph.sha
                ? ` · 问答镜像已经是 ${codeGraph.mirrorSha.slice(0, 8)}，图谱还在上一次提交`
                : ""}
            </p>
            {codeGraph.hasHtml ? (
              <p>
                <a className="bb-ask-link" href={`/api/projects/${id}/code-graph/html`} target="_blank" rel="noreferrer">
                  打开交互图谱
                </a>
              </p>
            ) : null}
            <FeatureMapBody body={codeGraph.body} githubUrl={project.github_url} branch={project.default_branch} />
          </>
        ) : (
          <p className="bb-muted">还没有。更新之后，这里按问答镜像的默认分支列出代码怎么连。</p>
        )}
      </section>

      {gaps.length > 0 ? (
        <section className="bb-card bb-section-card">
          <SectionTitle icon={<IconSearch size={16} />}>最近被判断为还没有的功能</SectionTitle>
          <ul className="bb-ask-gaps">
            {gaps.map((gap) => (
              <li key={gap.question}>
                {gap.question}
                <span>{gap.count} 次</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
