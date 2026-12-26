import { getDb } from "./db";
import { confirmedMemoryLine, markdownSection } from "./handbook-memory";
import { shanghaiDateKey } from "./time";

export type ConfirmedPractice = {
  bug_id: number;
  public_id: string;
  title: string;
  behavior: string;
  confirmed_at: string;
  line: string;
};

function oneLine(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * 已确认的做法：从已确认报障实时汇总，只读。
 * 取 `status = 'confirmed'` 的单，按最近进入 confirmed 的时间倒序；
 * 行为取最近一次提交修复（ready_to_release）说明里的「现在的表现」。
 */
export function listConfirmedPractices(projectId: number, limit = 100): ConfirmedPractice[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 100));
  const rows = getDb()
    .prepare(
      `SELECT
         b.id AS bug_id,
         b.public_id AS public_id,
         b.title AS title,
         (SELECT MAX(e.created_at)
            FROM bug_status_events e
           WHERE e.bug_id = b.id AND e.to_status = 'confirmed'
         ) AS confirmed_at
       FROM bugs b
       WHERE b.project_id = ? AND b.status = 'confirmed'
       ORDER BY COALESCE(confirmed_at, b.updated_at) DESC, b.id DESC`
    )
    .all(projectId) as {
    bug_id: number;
    public_id: string;
    title: string;
    confirmed_at: string | null;
  }[];
  const latestFix = getDb().prepare(
    `SELECT note FROM bug_status_events
     WHERE bug_id = ? AND to_status = 'ready_to_release'
       AND IFNULL(kind, 'transition') = 'transition'
     ORDER BY id DESC LIMIT 1`
  );
  const fallbackFix = getDb().prepare(
    `SELECT note FROM bug_status_events
     WHERE bug_id = ? AND to_status = 'ready_to_release'
     ORDER BY id DESC LIMIT 1`
  );
  return rows.slice(0, safeLimit).map((row) => {
    const fix =
      (latestFix.get(row.bug_id) as { note: string } | undefined) ||
      (fallbackFix.get(row.bug_id) as { note: string } | undefined);
    const behavior = markdownSection(fix?.note || "", "现在的表现").slice(0, 160);
    const confirmedAt = row.confirmed_at || "";
    const date = (confirmedAt && shanghaiDateKey(confirmedAt)) || confirmedAt.slice(0, 10);
    const title = oneLine(row.title);
    const head = `${date} ${row.public_id} ${title}`.trim();
    const line =
      confirmedAt
        ? confirmedMemoryLine({
            at: confirmedAt,
            publicId: row.public_id,
            title: row.title,
            note: fix?.note || "",
          })
        : head;
    return {
      bug_id: row.bug_id,
      public_id: row.public_id,
      title: row.title,
      behavior,
      confirmed_at: confirmedAt,
      line,
    };
  });
}
