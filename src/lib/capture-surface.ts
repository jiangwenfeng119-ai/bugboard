export type CaptureSurface = "browser" | "window" | "monitor";

export function displayMediaOptions(surface: CaptureSurface): DisplayMediaStreamOptions {
  const video: MediaTrackConstraints & { cursor?: string } = {
    frameRate: 15,
    displaySurface: surface,
    cursor: "always",
  };
  return {
    video,
    audio: true,
    preferCurrentTab: surface === "browser",
    selfBrowserSurface: surface === "browser" ? "include" : "exclude",
    monitorTypeSurfaces: surface === "monitor" ? "include" : "exclude",
    surfaceSwitching: "include",
    systemAudio: "include",
  } as DisplayMediaStreamOptions;
}

export function surfaceName(surface: string) {
  if (surface === "monitor") return "整个桌面";
  if (surface === "window") return "某个窗口";
  if (surface === "browser") return "当前标签页";
  return "画面";
}
