import { getDb } from "./db";
import { releasedMemoryLine } from "./handbook-memory";
import { shanghaiDateKey } from "./time";

export type ReleasedPractice = {
  bug_id: number;
  public_id: string;
  title: string;
  released_at: string;
  line: string;
};

function parseBugIds(raw: string | null) {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => Number(item))
      .filter((id) => Number.isInteger(id) && id > 0);
  } catch {
    return [];
  }
}

/**
 * 已发布：从成功发布记录实时汇总，只读。
 * 同一张单多次发布只保留最近一次。
 */
export function listReleasedPractices(projectId: number, limit = 100): ReleasedPractice[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 100));
  const releases = getDb()
    .prepare(
      `SELECT bug_ids, created_at
       FROM project_changes
       WHERE project_id = ? AND kind = 'release' AND result = 'success'
       ORDER BY id DESC`
    )
    .all(projectId) as { bug_ids: string | null; created_at: string }[];

  const seen = new Set<number>();
  const ordered: { bugId: number; releasedAt: string }[] = [];
  for (const release of releases) {
    for (const bugId of parseBugIds(release.bug_ids)) {
      if (seen.has(bugId)) continue;
      seen.add(bugId);
      ordered.push({ bugId, releasedAt: release.created_at });
    }
  }

  const lookup = getDb().prepare(
    "SELECT id, public_id, title FROM bugs WHERE id = ? AND project_id = ?"
  );
  const practices: ReleasedPractice[] = [];
  for (const item of ordered) {
    const bug = lookup.get(item.bugId, projectId) as
      | { id: number; public_id: string; title: string }
      | undefined;
    if (!bug) continue;
    const date = shanghaiDateKey(item.releasedAt) || item.releasedAt.slice(0, 10);
    practices.push({
      bug_id: bug.id,
      public_id: bug.public_id,
      title: bug.title,
      released_at: item.releasedAt,
      line: releasedMemoryLine({
        at: item.releasedAt,
        publicId: bug.public_id,
        title: bug.title,
      }) || `${date} ${bug.public_id} ${bug.title}`.trim(),
    });
    if (practices.length >= safeLimit) break;
  }
  return practices;
}
