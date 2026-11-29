import { requireUser } from "@/lib/session-guard";
import { getProject } from "@/lib/services";
import { listAskGaps, readFeatureMap } from "@/lib/ask-store";
import { readCodeGraph } from "@/lib/code-graph-store";
import { FeatureMapBody } from "./FeatureMapBody";
import { RefreshFeatureMap } from "./RefreshFeatureMap";
import { RefreshCodeGraph } from "./RefreshCodeGraph";

export const dynamic = "force-dynamic";

export default async function ProjectMapPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const projectId = Number(id);
  const project = getProject(identity, projectId);
  const featureMap = readFeatureMap(identity, projectId);
  const codeGraph = readCodeGraph(identity, projectId);
  const gaps = listAskGaps(identity, projectId);

  return (
    <div className="bb-map">
      <section className="bb-card bb-section-card">
        <div className="bb-section-head">
          <h2>功能地图</h2>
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
          <h2>代码图谱</h2>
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
          <h2>最近被判断为还没有的功能</h2>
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
