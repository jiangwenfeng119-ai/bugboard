export const ASK_READABLE_DOC = /\.(md|txt|docx|pdf|xlsx|zip)$/i;

export function isAskReadableDocument(filename: string) {
  return ASK_READABLE_DOC.test(filename);
}

export const PREVIEW_CHARS = 4000;
export const UNREADABLE_PDF = "这份 PDF 没有可提取的文字层，当前也识不出扫描件正文。";
export const UNREADABLE_FILE = "这份文件读不到正文。";
