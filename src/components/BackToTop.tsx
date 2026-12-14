"use client";

import { useEffect, useState } from "react";
import {
  resolveScrollJumpMode,
  type ScrollJumpMode,
} from "@/lib/back-to-top";
import { IconArrowDown, IconArrowUp } from "./Icons";

const SHEET_OPEN_CLASS = "bb-sheet-open";

export function BackToTop() {
  const [mode, setMode] = useState<ScrollJumpMode | null>(null);

  useEffect(() => {
    function sync() {
      const sheetOpen = document.body.classList.contains(SHEET_OPEN_CLASS);
      setMode(
        resolveScrollJumpMode({
          scrollY: window.scrollY,
          viewportHeight: window.innerHeight,
          documentHeight: document.documentElement.scrollHeight,
          sheetOpen,
        })
      );
    }
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      observer.disconnect();
    };
  }, []);

  if (!mode) return null;

  const goBottom = mode === "bottom";
  const label = goBottom ? "回到底部" : "回到顶部";

  return (
    <button
      type="button"
      className="bb-back-top"
      aria-label={label}
      title={label}
      onClick={() => {
        if (goBottom) {
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: "smooth",
          });
          return;
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
    >
      {goBottom ? <IconArrowDown size={18} /> : <IconArrowUp size={18} />}
      <span>{label}</span>
    </button>
  );
}
