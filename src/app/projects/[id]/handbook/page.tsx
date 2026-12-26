import Link from "next/link";
import {
  IconBook,
  IconCircleCheck,
  IconFolder,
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
import { getHandbook } from "@/lib/handbook";
import { conclusionLabel } from "@/lib/handbook-text";
import { hasPermission } from "@/lib/permissions";
import { profileFromRow } from "@/lib/project-profile";
import { listProjectDocuments } from "@/lib/project-documents";
import { projectHasLogo } from "@/lib/project-logo";
import { getProject } from "@/lib/services";
import { requireUser } from "@/lib/session-guard";
import { formatDateTime } from "@/lib/time";
import { listAskGaps, readFeatureMap } from "@/lib/ask-store";
import { readCodeGraph } from "@/lib/code-graph-store";
import { reportExcerpt } from "@/lib/code-graph-text";
import { listTestHandbook } from "@/lib/test-handbook";
import { computeProductFreshness } from "@/lib/product-freshness";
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
  const profile = profileFromRow(project);
  const documents = listProjectDocuments(identity, projectId);
  const testHandbook = listTestHandbook(identity, projectId);
  const stepCount = testHandbook.flows.reduce((sum, flow) => sum + flow.steps.length, 0);
  const freshnessNotes = computeProductFreshness({
    project,
    usage: handbook.usage,
    documents,
    codeGraph,
  });

  const legacyEnvironments = [
    { key: "dev_url", label: "开发环境", value: profile.dev_url, kind: "dev" as const },
    { key: "test_url", label: "测试环境", value: profile.test_url, kind: "test" as const },
    { key: "prod_url", label: "生产环境", value: profile.prod_url, kind: "prod" as const },
  ].filter((item) => item.value.trim());
  const defaultEnv = profile.verify_env;

  return (
    <div className="bb-handbook">
      <FreshnessBand notes={freshnessNotes} />

      <ProductOverview
        projectId={projectId}
        name={project.name}
        code={project.code}
        description={project.description}
        hasLogo={projectHasLogo(project)}
        updatedAt={project.updated_at}
        profile={profile}
        documents={documents}
        canEdit={canEdit}
      />

      <section className="bb-card bb-section-card">
        <SectionTitle icon={<IconFolder size={16} />}>环境</SectionTitle>
        {legacyEnvironments.length === 0 && !profile.design_url && !profile.docs_url && documents.length === 0 ? (
          <p className="bb-muted">还没有填写环境地址，也没有上传设计稿或需求文档。</p>
        ) : (
          <>
            {legacyEnvironments.length > 0 ? (
              <div className="bb-env-cards">
                {legacyEnvironments.map((env) => (
                  <article
                    key={env.key}
                    className={`bb-card bb-env-card${defaultEnv === env.kind ? " is-default" : ""}`}
                  >
                    <div className="bb-env-head">
                      <h3>{env.label}</h3>
                      {defaultEnv === env.kind ? <span className="bb-badge">默认验收</span> : null}
                    </div>
                    <p>
                      <a className="bb-ask-link" href={env.value} target="_blank" rel="noreferrer">
                        {env.value}
                      </a>
                    </p>
                  </article>
                ))}
              </div>
            ) : null}
            {profile.design_url || profile.docs_url ? (
              <dl className="bb-profile-grid">
                {profile.design_url ? (
                  <>
                    <dt>设计稿</dt>
                    <dd>
                      <a href={profile.design_url} target="_blank" rel="noreferrer">
                        {profile.design_url}
                      </a>
                    </dd>
                  </>
                ) : null}
                {profile.docs_url ? (
                  <>
                    <dt>需求文档</dt>
                    <dd>
                      <a href={profile.docs_url} target="_blank" rel="noreferrer">
                        {profile.docs_url}
                      </a>
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : null}
            {documents.length > 0 ? (
              <ul className="bb-doc-list">
                {documents.map((doc) => (
                  <li key={doc.id}>
                    <a href={`/api/projects/${projectId}/documents/${doc.id}`} target="_blank" rel="noreferrer">
                      {doc.kind === "design" ? "设计稿" : "需求文档"} · {doc.filename}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </section>

      <section className="bb-card bb-section-card bb-product-group">
        <SectionTitle icon={<IconBook size={16} />}>知识</SectionTitle>
        <div className="bb-product-knowledge">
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
              body={featureMap.body}
              githubUrl={project.github_url}
              branch={project.default_branch}
            />
          ) : (
            <p className="bb-muted">还没有。更新之后，这里按当前默认分支列出模块和入口。</p>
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
              githubUrl={project.github_url}
              branch={project.default_branch}
            />
            <details className="bb-code-graph-full">
              <summary>展开全文</summary>
              <FeatureMapBody
                body={codeGraph.body}
                githubUrl={project.github_url}
                branch={project.default_branch}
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
      </section>
    </div>
  );
}
