/**
 * 対応言語の定義。言語を追加するときは、この配列に1件追加するだけでよい。
 * - code: 保存データに記録される識別子（変更しないこと）
 * - name: 画面に表示する名前
 * - promptName: AIへの指示で使う言語名
 * - promptNotes: その言語に固有の注意点（AIへの指示に追加される）
 */
export interface LanguageDef {
  code: string;
  name: string;
  promptName: string;
  promptNotes: string;
}

export const LANGUAGES: LanguageDef[] = [
  {
    code: 'en',
    name: '英語',
    promptName: 'English',
    promptNotes:
      '- 英語の綴りは、テキストが英式か米式かに合わせて統一する。\n' +
      '- 縮約形（don\'t など）はテキストの表記に従う。',
  },
  {
    code: 'de',
    name: 'ドイツ語',
    promptName: 'German (Deutsch)',
    promptNotes:
      '- ウムラウト（ä, ö, ü, Ä, Ö, Ü）と ß を正確に書く。ae/oe/ue/ss への置き換えはしない（テキストが意図的にそう書いている場合を除く）。\n' +
      '- 名詞と名詞化した語は必ず大文字で始める。敬称の Sie/Ihnen/Ihr は大文字、人称代名詞の sie は小文字を正しく区別する。\n' +
      '- 手書きの大文字・小文字やウムラウトの点の有無は特に注意して読み、文法上ありえない形なら誤りとして訂正する。\n' +
      '- 動詞の位置（定動詞第2位、副文の後置）、格変化、形容詞語尾を検証する。',
  },
];

export function getLanguage(code: string): LanguageDef | undefined {
  return LANGUAGES.find((l) => l.code === code);
}

export function languageName(code: string): string {
  return getLanguage(code)?.name ?? code;
}

export function isKnownLanguage(code: unknown): code is string {
  return typeof code === 'string' && LANGUAGES.some((l) => l.code === code);
}
