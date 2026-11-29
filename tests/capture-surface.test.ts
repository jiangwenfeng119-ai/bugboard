import { describe, expect, it } from "vitest";
import { displayMediaOptions, surfaceName } from "../src/lib/capture-surface";

describe("capture surface", () => {
  it("asks for the current tab and keeps the pointer", () => {
    const options = displayMediaOptions("browser");
    expect(options).toMatchObject({
      audio: true,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
      monitorTypeSurfaces: "exclude",
      systemAudio: "include",
      video: { displaySurface: "browser", cursor: "always", frameRate: 15 },
    });
  });

  it("asks for one window", () => {
    const options = displayMediaOptions("window");
    expect(options).toMatchObject({
      preferCurrentTab: false,
      selfBrowserSurface: "exclude",
      monitorTypeSurfaces: "exclude",
      video: { displaySurface: "window", cursor: "always" },
    });
  });

  it("asks for the whole desktop", () => {
    const options = displayMediaOptions("monitor");
    expect(options).toMatchObject({
      preferCurrentTab: false,
      monitorTypeSurfaces: "include",
      video: { displaySurface: "monitor", cursor: "always" },
    });
  });

  it("names the surface the browser actually granted", () => {
    expect(surfaceName("monitor")).toBe("整个桌面");
    expect(surfaceName("window")).toBe("某个窗口");
    expect(surfaceName("browser")).toBe("当前标签页");
    expect(surfaceName("")).toBe("画面");
  });
});
