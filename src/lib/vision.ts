export function visionConfigured() {
  return Boolean(process.env.VISION_BASE_URL && process.env.VISION_API_KEY);
}

type ChatResponse = {
  choices?: { message?: { content?: string } }[];
};

/** OpenAI-compatible vision OCR. Only called when VISION_BASE_URL and VISION_API_KEY are both set. */
export async function ocrImages(images: { mime: string; data: Buffer }[]): Promise<string> {
  const base = process.env.VISION_BASE_URL?.replace(/\/$/, "");
  const key = process.env.VISION_API_KEY;
  if (!base || !key || images.length === 0) return "";
  const content: Array<Record<string, unknown>> = [
    {
      type: "text",
      text: "这是扫描件页面。只抄出图上能看清的文字，按阅读顺序写。看不清就留空，不要编。",
    },
  ];
  for (const image of images.slice(0, 2)) {
    if (image.data.length > 1_800_000) continue;
    content.push({
      type: "image_url",
      image_url: { url: `data:${image.mime};base64,${image.data.toString("base64")}` },
    });
  }
  if (content.length < 2) return "";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.VISION_MODEL || "gpt-4o-mini",
      messages: [{ role: "user", content }],
      max_tokens: 2000,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) return "";
  const data = (await res.json()) as ChatResponse;
  return String(data.choices?.[0]?.message?.content || "").trim();
}
