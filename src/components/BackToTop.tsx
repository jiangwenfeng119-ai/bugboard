"use client";

import { useEffect, useState } from "react";
import { shouldShowBackToTop } from "@/lib/back-to-top";
import { IconArrowUp } from "./Icons";

const SHEET_OPEN_CLASS = "bb-sheet-open";

export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    function sync() {
      const sheetOpen = document.body.classList.contains(SHEET_OPEN_CLASS);
      setVisible(shouldShowBackToTop(window.scrollY, undefined, sheetOpen));
    }
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      window.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      className="bb-back-top"
      aria-label="回到顶部"
      title="回到顶部"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
    >
      <IconArrowUp size={18} />
      <span>回到顶部</span>
    </button>
  );
}
