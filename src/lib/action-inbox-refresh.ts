export const ACTION_INBOX_REFRESH_EVENT = "bb:action-inbox-refresh";

/** Tell the top-bar bell to reload after inbox-changing work. */
export function notifyActionInboxChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACTION_INBOX_REFRESH_EVENT));
}
