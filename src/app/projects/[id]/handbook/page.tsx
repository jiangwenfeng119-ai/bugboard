import Link from "next/link";
import {
  IconCircleCheck,
  IconMap,
  IconNodes,
  IconSearch,
  IconShield,
  IconStamp,
} from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import { HandbookSection } from "./HandbookSection";
import { ProductOverview } from "./ProductOverview";
import { FreshnessBand } from "./ProductFreshness";
import { EnvironmentCards } from "./EnvironmentCards";
import { KnowledgeList } from "./KnowledgeList";
import { ConfirmedPracticesList } from "./ConfirmedPracticesList";
import { ReleasedPracticesList } from "./ReleasedPracticesList";
import { ProductSearch } from "./ProductSearch";
import { conclusionLabel } from "@/lib/handbook-text";
import { hasPermission } from "@/lib/permissions";
import { knowledgeRelatedToGraph, productOverview } from "@/lib/product-center";
import { projectHasLogo } from "@/lib/project-logo";
import { getProject } from "@/lib/services";
import { requireUser } from "@/lib/session-guard";
import { formatDateTime } from "@/lib/time";
import { codeGraphMatchText, readCodeGraph } from "@/lib/code-graph-store";
import { readFeatureMap } from "@/lib/ask-store";
import { reportExcerpt } from "@/lib/code-graph-text";
import { listTestHandbook } from "@/lib/test-handbook";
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
  const data = productOverview(identity, projectId);
  const canEdit = hasPermission(identity, "handbook.edit");
  const canOpenAsk = hasPermission(identity, "admin.enter");
  const featureMap = readFeatureMap(identity, projectId);
  const featureMapBody = featureMap?.body || data.featureMapBody || "";
  const codeGraph = readCodeGraph(identity, projectId);
  const profile = data.profile;
  const testHandbook = listTestHandbook(identity, projectId);
  const stepCount = testHandbook.flows.reduce((sum, flow) => sum + flow.steps.length, 0);
  const historyCount = data.knowledge.filter((item) => item.category === "history").length;
  const relatedKnowledge = codeGraph
    ? knowledgeRelatedToGraph(
        data.knowledge,
        data.knowledge.some((item) => item.file_refs.length > 0)
          ? codeGraphMatchText(identity, projectId)
          : codeGraph.body
      )
    : [];

  return (
    <div className="bb-handbook">
      <FreshnessBand notes={data.freshness.staleNotes} />

      <ProductSearch projectId={projectId} />

      <ProductOverview
        projectId={projectId}
        name={data.project.name}
        code={data.project.code}
        description={data.project.description}
        hasLogo={projectHasLogo(project)}
        updatedAt={data.project.updated_at}
        profile={profile}
        documents={data.documents}
        canEdit={canEdit}
      />

      <EnvironmentCards
        projectId={projectId}
        environments={data.environments}
        profile={profile}
        documents={data.documents}
        canEdit={canEdit}
      />

      <section className="bb-card bb-section-card bb-product-group">
        <SectionTitle icon={<IconStamp size={16} />}>知识</SectionTitle>
        <div className="bb-product-knowledge">
          {historyCount > 0 ? (
            <p className="bb-muted">
              已从手册自动迁出 {historyCount} 条历史自动条目到下方「知识条目」的「历史记录」，手写正文不再占用这些条目。
            </p>
          ) : null}
          <div id="usage">
          <HandbookSection
            projectId={projectId}
            title="现在怎么用"
            icon={<IconStamp size={16} />}
            field="usage"
            value={data.handbook.usage}
            canEdit={canEdit}
          />
          </div>
          <ConfirmedPracticesList
            projectId={projectId}
            practices={data.handbook.confirmedPractices}
          />
          <KnowledgeList
            projectId={projectId}
            items={data.knowledge}
            canEdit={canEdit}
            githubUrl={profile.github_url}
            branch={profile.default_branch}
            canOpenAsk={canOpenAsk}
          />
          <section className="bb-card bb-section-card" id="decisions">
            <div className="bb-section-head">
              <SectionTitle icon={<IconStamp size={16} />}>产品决定</SectionTitle>
            </div>
            {data.handbook.decisions.length === 0 ? (
              <p className="bb-muted">还没有产品决定。点可以做或不做之后会出现在这里。</p>
            ) : (
              data.handbook.decisions.map((decision) => (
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
                      <Link href={`/bugs/${decision.bug_id}`} prefetch={false}>
                        {decision.public_id}
                      </Link>
                    ) : (
                      decision.public_id
                    )}{" "}
                    {decision.title}
                  </h3>
                  {decision.note ? <p>{decision.note}</p> : null}
                </article>
              ))
            )}
          </section>
          <div id="boundaries">
          <HandbookSection
            projectId={projectId}
            title="给 Agent 的边界"
            icon={<IconShield size={16} />}
            field="boundaries"
            value={data.handbook.boundaries}
            canEdit={canEdit}
          />
          </div>
          <div id="release-notes">
          <HandbookSection
            projectId={projectId}
            title="验收与上线"
            icon={<IconCircleCheck size={16} />}
            field="release_notes"
            value={data.handbook.release_notes}
            canEdit={canEdit}
          />
          </div>
          <ReleasedPracticesList
            projectId={projectId}
            practices={data.handbook.releasedPractices}
          />
        </div>
      </section>

      <section className="bb-product-structure">
        <h2 className="bb-product-group-title">产品结构与质量</h2>
        <section className="bb-card bb-section-card">
          <div className="bb-section-head">
            <SectionTitle icon={<IconMap size={16} />}>功能地图</SectionTitle>
            <RefreshFeatureMap projectId={projectId} />
          </div>
          {featureMap ? (
            <FeatureMapBody
              body={featureMapBody}
              githubUrl={profile.github_url}
              branch={profile.default_branch}
            />
          ) : (
            <p className="bb-muted">还没有。更新之后，这里按当前工作区里的代码列出模块和入口。</p>
          )}
        </section>

        {codeGraph ? (
          <section className="bb-card bb-section-card">
            <div className="bb-section-head">
              <SectionTitle icon={<IconNodes size={16} />}>代码图谱</SectionTitle>
              <RefreshCodeGraph projectId={projectId} />
            </div>
            <p className="bb-muted">
              基于 {codeGraph.sha.slice(0, 8)}
              {codeGraph.nodes > 0 ? ` · ${codeGraph.nodes} 个节点 · ${codeGraph.edges} 条边` : ""}
              {codeGraph.mirrorSha && codeGraph.mirrorSha !== codeGraph.sha
                ? ` · 项目代码已经是 ${codeGraph.mirrorSha.slice(0, 8)}，图谱还在上一次提交`
                : ""}
            </p>
            {relatedKnowledge.length > 0 ? (
              <p className="bb-muted bb-graph-knowledge">
                与这些知识条目相关：
                {relatedKnowledge.map((item, index) => (
                  <span key={item.id}>
                    {index > 0 ? "、" : " "}
                    <a className="bb-ask-link" href={`#knowledge-${item.id}`}>
                      {item.title}
                    </a>
                  </span>
                ))}
              </p>
            ) : null}
            {codeGraph.hasHtml ? (
              <p>
                <a
                  className="bb-ask-link"
                  href={`/api/projects/${id}/code-graph/html`}
                  target="_blank"
                  rel="noreferrer"
                >
                  打开交互图谱
                </a>
              </p>
            ) : null}
            <FeatureMapBody
              body={reportExcerpt(codeGraph.body, 1500)}
              githubUrl={profile.github_url}
              branch={profile.default_branch}
            />
            <details className="bb-code-graph-full">
              <summary>展开全文</summary>
              <FeatureMapBody
                body={codeGraph.body}
                githubUrl={profile.github_url}
                branch={profile.default_branch}
              />
            </details>
          </section>
        ) : null}

        {testHandbook.flows.length > 0 ? (
          <section className="bb-card bb-section-card">
            <SectionTitle icon={<IconCircleCheck size={16} />}>测试手册</SectionTitle>
            <p>
              共 {testHandbook.flows.length} 条流程 · {stepCount} 个步骤 ·{" "}
              <Link className="bb-ask-link" href={`/projects/${projectId}/tests`}>
                打开测试页
              </Link>
            </p>
          </section>
        ) : null}

        {data.askGaps.length > 0 ? (
          <section className="bb-card bb-section-card">
            <SectionTitle icon={<IconSearch size={16} />}>最近被判断为还没有的功能</SectionTitle>
            <ul className="bb-ask-gaps">
              {data.askGaps.map((gap) => (
                <li key={gap.question}>
                  {gap.question}
                  <span>{gap.count} 次</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </section>
    </div>
  );
}
