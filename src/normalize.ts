/**
 * 重複判定用に原文を正規化する。
 * - 前後の空白を除く
 * - 連続する空白（全角スペース・改行を含む）を1つの半角スペースにする
 * - 末尾のピリオドの有無を無視する
 * - 大文字・小文字は区別する（ドイツ語の Sie / sie は意味が異なるため）
 */
export function normalizeOriginal(text: string): string {
  return text
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
    .replace(/\s*\.+$/, '')
    .trim();
}

export function duplicateKey(lang: string, original: string): string {
  return `${lang}\u0000${normalizeOriginal(original)}`;
}

/** 表示・保存用に原文の空白だけを整える（ピリオドは残す） */
export function tidyText(text: string): string {
  return text.replace(/[ \t\u3000]+/g, ' ').trim();
}
