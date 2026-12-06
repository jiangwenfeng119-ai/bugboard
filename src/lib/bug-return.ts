export type BugReturnSource = "work" | "inbox";

export function parseBugReturnSource(raw?: string | null): BugReturnSource | null {
  if (raw === "work" || raw === "inbox") return raw;
  return null;
}

/** Project group to keep open when returning to 待我处理. */
export function parseInboxOpenProject(raw?: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

/** Where to go after finishing a list-sourced next-step action. */
export function bugReturnHref(source: BugReturnSource, projectId: number): string {
  if (source === "work") return `/projects/${projectId}/work`;
  return `/projects?inbox=${projectId}`;
}

export function bugReturnCrumbLabel(source: BugReturnSource): string {
  if (source === "work") return "工作";
  return "待我处理";
}

export function bugDetailHref(
  bugId: number,
  source?: BugReturnSource | null,
  projectId?: number
): string {
  if (!source) return `/bugs/${bugId}`;
  const sp = new URLSearchParams({ from: source });
  if (source === "inbox" && projectId && Number.isInteger(projectId) && projectId > 0) {
    sp.set("inboxProject", String(projectId));
  }
  return `/bugs/${bugId}?${sp}`;
}
