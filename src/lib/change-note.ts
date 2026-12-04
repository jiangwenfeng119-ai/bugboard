/** True when an element is vertically clipped by line-clamp / overflow. */
export function isVerticallyClamped(el: Pick<HTMLElement, "scrollHeight" | "clientHeight">) {
  return el.scrollHeight > el.clientHeight + 1;
}
