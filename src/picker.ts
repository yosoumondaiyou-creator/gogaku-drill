import type { Rating, RatingEntry, Sentence } from './types';

/** 直近の評価ごとの抽選の重み */
export const WEIGHTS = {
  bad: 5,
  partial: 3,
  good: 1,
  unseen: 5,
} as const;

/** 直近の評価（履歴が空なら null = 未出題） */
export function latestRating(history: RatingEntry[]): Rating | null {
  let latest: RatingEntry | null = null;
  for (const entry of history) {
    if (!latest || entry.at >= latest.at) latest = entry;
  }
  return latest ? latest.rating : null;
}

export function weightOf(sentence: Sentence): number {
  const r = latestRating(sentence.history);
  return r === null ? WEIGHTS.unseen : WEIGHTS[r];
}

/** 出題対象になる文（言語・単元が一致し、「要確認」でないもの） */
export function eligibleSentences(all: Sentence[], lang: string, units: string[]): Sentence[] {
  const unitSet = new Set(units);
  return all.filter((s) => s.lang === lang && unitSet.has(s.unit) && !s.needsReview);
}

/**
 * 重み付きで次の文を抽選する。
 * - 対象が2文以上ある場合は、直前の文（previousId）を除外する
 * - 対象が0件なら null
 * @param random 0以上1未満の乱数を返す関数（テスト用に差し替え可能）
 */
export function pickNext(
  candidates: Sentence[],
  previousId: string | null,
  random: () => number = Math.random,
): Sentence | null {
  if (candidates.length === 0) return null;
  let pool = candidates;
  if (candidates.length >= 2 && previousId !== null) {
    const filtered = candidates.filter((s) => s.id !== previousId);
    if (filtered.length > 0) pool = filtered;
  }
  const weights = pool.map(weightOf);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/**
 * 評価を履歴に反映した新しい履歴を返す。
 * 同じセッション・同じ出題位置の評価がすでにあれば上書きし、なければ追加する。
 */
export function applyRating(
  history: RatingEntry[],
  rating: Rating,
  sessionId: string,
  slot: number,
  at: string = new Date().toISOString(),
): RatingEntry[] {
  const idx = history.findIndex((h) => h.sessionId === sessionId && h.slot === slot);
  const entry: RatingEntry = { at, rating, sessionId, slot };
  if (idx >= 0) {
    const next = history.slice();
    next[idx] = entry;
    return next;
  }
  return [...history, entry];
}
