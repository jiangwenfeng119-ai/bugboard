export type BugReturnSource = "work" | "inbox";

export function parseBugReturnSource(raw?: string | null): BugReturnSource | null {
  if (raw === "work" || raw === "inbox") return raw;
  return null;
}

/** Where to go after finishing a list-sourced next-step action. */
export function bugReturnHref(source: BugReturnSource, projectId: number): string {
  if (source === "work") return `/projects/${projectId}/work`;
  return "/projects";
}

export function bugReturnCrumbLabel(source: BugReturnSource): string {
  if (source === "work") return "工作";
  return "待我处理";
}

export function bugDetailHref(bugId: number, source?: BugReturnSource | null): string {
  if (!source) return `/bugs/${bugId}`;
  return `/bugs/${bugId}?from=${source}`;
}
