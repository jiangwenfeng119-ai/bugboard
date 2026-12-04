import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

describe("image preview Escape nesting", () => {
  it("lightbox Escape stops bubbling so parent sheets stay open", () => {
    const lightbox = fs.readFileSync(
      path.join(process.cwd(), "src/components/ImageLightbox.tsx"),
      "utf8"
    );
    expect(lightbox).toContain("stopImmediatePropagation");
    expect(lightbox).toContain('addEventListener("keydown", onKey, true)');
  });

  it("new-bug sheet ignores Escape while a nested modal is open", () => {
    const panel = fs.readFileSync(
      path.join(process.cwd(), "src/app/projects/[id]/bugs/NewBugPanel.tsx"),
      "utf8"
    );
    expect(panel).toContain('classList.contains("bb-modal-open")');
  });
});
