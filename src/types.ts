export type Rating = 'good' | 'partial' | 'bad';

export const RATING_LABELS: Record<Rating, string> = {
  good: '書けた',
  partial: '一部間違えた',
  bad: '書けなかった',
};

export const RATING_MARKS: Record<Rating, string> = {
  good: '○',
  partial: '△',
  bad: '×',
};

export interface RatingEntry {
  /** 評価した日時（ISO 8601） */
  at: string;
  rating: Rating;
  /** 出題セッションのID。同じセッション内で再評価したときの上書きに使う */
  sessionId?: string;
  /** セッション内の出題位置。同じ位置の再評価は上書きする */
  slot?: number;
}

export interface Sentence {
  id: string;
  /** 言語コード（languages.ts の code） */
  lang: string;
  unit: string;
  /** 原文 */
  original: string;
  /** 日本語訳 */
  japanese: string;
  /** 解説 */
  explanation: string;
  /** 別解 */
  alternatives: string[];
  /** 「要確認」フラグ。true の間は出題しない */
  needsReview: boolean;
  /** 「要確認」の理由（任意） */
  reviewNote?: string;
  /** 登録日時（ISO 8601） */
  createdAt: string;
  /** 最終更新日時（ISO 8601） */
  updatedAt?: string;
  /** 理解度の履歴 */
  history: RatingEntry[];
}
