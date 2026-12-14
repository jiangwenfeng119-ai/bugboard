/** Scroll past this many pixels before the back-to-top control appears. */
export const BACK_TO_TOP_THRESHOLD_PX = 320;

/** Must stay below `.bb-panel` (35) so sheet foot actions stay clickable. */
export const BACK_TO_TOP_Z_INDEX = 25;

export type ScrollJumpMode = "top" | "bottom";

export function shouldShowBackToTop(
  scrollY: number,
  thresholdPx = BACK_TO_TOP_THRESHOLD_PX,
  sheetOpen = false
): boolean {
  if (sheetOpen) return false;
  return scrollY > thresholdPx;
}

/** Decide whether to offer jump-to-top, jump-to-bottom, or hide. */
export function resolveScrollJumpMode(input: {
  scrollY: number;
  viewportHeight: number;
  documentHeight: number;
  thresholdPx?: number;
  sheetOpen?: boolean;
}): ScrollJumpMode | null {
  const thresholdPx = input.thresholdPx ?? BACK_TO_TOP_THRESHOLD_PX;
  if (input.sheetOpen) return null;

  const scrollable = input.documentHeight - input.viewportHeight;
  if (scrollable <= thresholdPx) return null;

  if (input.scrollY <= thresholdPx) return "bottom";
  return "top";
}
