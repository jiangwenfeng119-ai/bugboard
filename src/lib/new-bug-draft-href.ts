/** 新建报障的地址留在当前页，只改草稿编号，不换分区。 */
export function newBugDraftHref(pathname: string, search: string, draftId: number | null): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (draftId != null && draftId > 0) params.set("draft", String(draftId));
  else params.delete("draft");
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function parseDraftId(value: string | string[] | undefined | null): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}
