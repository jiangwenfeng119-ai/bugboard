/** Scroll past this many pixels before the back-to-top control appears. */
export const BACK_TO_TOP_THRESHOLD_PX = 320;

/** Must stay below `.bb-panel` (35) so sheet foot actions stay clickable. */
export const BACK_TO_TOP_Z_INDEX = 25;

export function shouldShowBackToTop(
  scrollY: number,
  thresholdPx = BACK_TO_TOP_THRESHOLD_PX,
  sheetOpen = false
): boolean {
  if (sheetOpen) return false;
  return scrollY > thresholdPx;
}
