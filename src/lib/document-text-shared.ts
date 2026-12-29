export const ASK_READABLE_DOC = /\.(md|txt|docx|pdf|xlsx)$/i;

export function isAskReadableDocument(filename: string) {
  return ASK_READABLE_DOC.test(filename);
}
