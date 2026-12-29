import { ocrImages } from "./vision";

export async function ocrPdfPages(buffer: Buffer) {
  const { getDocumentProxy, extractImages, renderPageAsImage } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const pages = Math.min(pdf.numPages, 2);
  const images: { mime: string; data: Buffer }[] = [];
  for (let page = 1; page <= pages; page++) {
    try {
      const rendered = await renderPageAsImage(pdf, page, {
        width: 1200,
        canvasImport: () => import("@napi-rs/canvas"),
      });
      images.push({ mime: "image/png", data: Buffer.from(rendered) });
      continue;
    } catch {
      // 渲染失败时改抽页内图
    }
    try {
      const extracted = await extractImages(pdf, page, { format: "png" });
      const first = extracted.find((item) => item.data && item.data.length > 32);
      if (first?.data) images.push({ mime: "image/png", data: Buffer.from(first.data) });
    } catch {
      // 这一页没有可用的图
    }
  }
  return ocrImages(images);
}
