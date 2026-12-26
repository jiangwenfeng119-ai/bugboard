import { getDb } from "./db";
import { HANDBOOK_USAGE_MAX } from "./limits";
import { MIRROR_STALE_MS } from "./work-board";
import type { ProjectDocument } from "./project-documents";
import type { ProjectRow } from "./types";

export type CodeGraphSummary = {
  sha: string;
  mirrorSha: string;
  nodes: number;
  edges: number;
  hasHtml: boolean;
  updatedAt: string;
} | null;

export function computeProductFreshness(input: {
  project: Pick<ProjectRow, "id" | "github_url">;
  usage: string;
  documents: ProjectDocument[];
  codeGraph: CodeGraphSummary;
  now?: number;
}) {
  const notes: string[] = [];
  const now = input.now ?? Date.now();
  const mirror = getDb()
    .prepare("SELECT head_sha, updated_at FROM ask_mirrors WHERE project_id = ?")
    .get(input.project.id) as { head_sha: string; updated_at: string } | undefined;

  if (input.project.github_url.trim()) {
    if (!mirror) {
      notes.push("还没有源码镜像，问答对不上现在的代码。");
    } else {
      const at = Date.parse(mirror.updated_at);
      if (Number.isFinite(at) && now - at >= MIRROR_STALE_MS) {
        notes.push(`源码镜像超过 3 天未更新（最近 ${mirror.updated_at.slice(0, 10)}）。`);
      }
      if (input.codeGraph && input.codeGraph.sha && mirror.head_sha && input.codeGraph.sha !== mirror.head_sha) {
        notes.push(
          `源码镜像已经是 ${mirror.head_sha.slice(0, 8)}，代码图谱还在 ${input.codeGraph.sha.slice(0, 8)}。`
        );
      }
    }
  }

  if (input.documents.length > 0 && !input.documents.some((doc) => /\.(md|txt)$/i.test(doc.filename))) {
    notes.push("上传的文档里没有 .md 或 .txt，问答读不到它们的正文。");
  }

  if (input.usage.length >= HANDBOOK_USAGE_MAX * 0.9) {
    notes.push(`现在怎么用已到 ${input.usage.length} / ${HANDBOOK_USAGE_MAX} 字，接近上限。`);
  }

  return notes;
}
