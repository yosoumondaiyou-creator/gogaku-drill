import { describe, expect, it } from 'vitest';
import {
  WEIGHTS,
  applyRating,
  eligibleSentences,
  latestRating,
  pickNext,
  weightOf,
} from '../src/picker';
import type { Rating, Sentence } from '../src/types';

function s(id: string, opts: Partial<Sentence> & { ratings?: Rating[] } = {}): Sentence {
  const history = (opts.ratings ?? []).map((rating, i) => ({
    at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    rating,
  }));
  return {
    id,
    lang: opts.lang ?? 'en',
    unit: opts.unit ?? 'U1',
    original: opts.original ?? `Sentence ${id}.`,
    japanese: '訳',
    explanation: '解説',
    alternatives: [],
    needsReview: opts.needsReview ?? false,
    createdAt: '2026-01-01T00:00:00.000Z',
    history: opts.history ?? history,
  };
}

/** 再現性のある疑似乱数（mulberry32） */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('重み', () => {
  it('仕様どおりの重み（書けなかった5・一部間違えた3・書けた1・未出題5）', () => {
    expect(WEIGHTS).toEqual({ bad: 5, partial: 3, good: 1, unseen: 5 });
    expect(weightOf(s('a'))).toBe(5);
    expect(weightOf(s('a', { ratings: ['bad'] }))).toBe(5);
    expect(weightOf(s('a', { ratings: ['partial'] }))).toBe(3);
    expect(weightOf(s('a', { ratings: ['good'] }))).toBe(1);
  });

  it('直近の評価だけを使う', () => {
    expect(weightOf(s('a', { ratings: ['bad', 'bad', 'good'] }))).toBe(1);
    expect(weightOf(s('a', { ratings: ['good', 'partial'] }))).toBe(3);
  });

  it('履歴の並び順ではなく日時で直近を判定する', () => {
    const history = [
      { at: '2026-03-01T00:00:00.000Z', rating: 'good' as const },
      { at: '2026-01-01T00:00:00.000Z', rating: 'bad' as const },
    ];
    expect(latestRating(history)).toBe('good');
    expect(latestRating([])).toBeNull();
  });
});

describe('出題対象', () => {
  it('言語・単元で絞り込み、「要確認」を除外する', () => {
    const all = [
      s('1', { lang: 'en', unit: 'A' }),
      s('2', { lang: 'en', unit: 'B' }),
      s('3', { lang: 'en', unit: 'C' }),
      s('4', { lang: 'de', unit: 'A' }),
      s('5', { lang: 'en', unit: 'A', needsReview: true }),
    ];
    expect(eligibleSentences(all, 'en', ['A', 'B']).map((x) => x.id)).toEqual(['1', '2']);
    expect(eligibleSentences(all, 'de', ['A']).map((x) => x.id)).toEqual(['4']);
    expect(eligibleSentences(all, 'en', [])).toEqual([]);
  });
});

describe('pickNext', () => {
  it('対象が0件なら null', () => {
    expect(pickNext([], null)).toBeNull();
    expect(pickNext([], 'x')).toBeNull();
  });

  it('対象が1件なら、直前と同じでもその文を出す', () => {
    const only = s('only');
    expect(pickNext([only], 'only')?.id).toBe('only');
  });

  it('対象が2件以上なら、同じ文を連続で出さない', () => {
    const list = [s('a'), s('b', { ratings: ['good'] })];
    const rand = seeded(1);
    let prev: string | null = null;
    for (let i = 0; i < 2000; i++) {
      const next: Sentence = pickNext(list, prev, rand)!;
      expect(next.id).not.toBe(prev);
      prev = next.id;
    }
  });

  it('乱数の境界で正しい文を選ぶ（累積重み）', () => {
    // 重み: a=1(good), b=3(partial), c=5(bad) 合計9
    const list = [s('a', { ratings: ['good'] }), s('b', { ratings: ['partial'] }), s('c', { ratings: ['bad'] })];
    expect(pickNext(list, null, () => 0)!.id).toBe('a');
    expect(pickNext(list, null, () => 0.99 / 9)!.id).toBe('a');
    expect(pickNext(list, null, () => 1 / 9)!.id).toBe('b');
    expect(pickNext(list, null, () => 3.99 / 9)!.id).toBe('b');
    expect(pickNext(list, null, () => 4 / 9)!.id).toBe('c');
    expect(pickNext(list, null, () => 0.999999)!.id).toBe('c');
  });

  it('多数回の抽選で、出現比率が重みに比例する', () => {
    const list = [
      s('good', { ratings: ['good'] }),
      s('partial', { ratings: ['partial'] }),
      s('bad', { ratings: ['bad'] }),
      s('unseen'),
    ];
    const rand = seeded(42);
    const counts: Record<string, number> = { good: 0, partial: 0, bad: 0, unseen: 0 };
    const N = 140_000;
    for (let i = 0; i < N; i++) counts[pickNext(list, null, rand)!.id]++;
    const total = 1 + 3 + 5 + 5;
    for (const [id, w] of [['good', 1], ['partial', 3], ['bad', 5], ['unseen', 5]] as const) {
      expect(counts[id] / N).toBeCloseTo(w / total, 2);
    }
  });

  it('直前の文を除いた残りで重み付けする', () => {
    const list = [s('prev'), s('good', { ratings: ['good'] }), s('bad', { ratings: ['bad'] })];
    const rand = seeded(7);
    const counts: Record<string, number> = { prev: 0, good: 0, bad: 0 };
    const N = 60_000;
    for (let i = 0; i < N; i++) counts[pickNext(list, 'prev', rand)!.id]++;
    expect(counts.prev).toBe(0);
    expect(counts.good / N).toBeCloseTo(1 / 6, 2);
    expect(counts.bad / N).toBeCloseTo(5 / 6, 2);
  });
});

describe('applyRating（セッション内の再評価）', () => {
  it('新しい位置の評価は履歴に追加する', () => {
    const h1 = applyRating([], 'bad', 'sess1', 0, '2026-01-01T00:00:00.000Z');
    const h2 = applyRating(h1, 'good', 'sess1', 3, '2026-01-01T00:05:00.000Z');
    expect(h2).toHaveLength(2);
    expect(latestRating(h2)).toBe('good');
  });

  it('同じセッション・同じ位置の再評価は上書きする', () => {
    const base = [{ at: '2025-12-01T00:00:00.000Z', rating: 'good' as const, sessionId: 'old', slot: 0 }];
    const h1 = applyRating(base, 'bad', 'sess1', 2, '2026-01-01T00:00:00.000Z');
    const h2 = applyRating(h1, 'partial', 'sess1', 2, '2026-01-01T00:01:00.000Z');
    expect(h2).toHaveLength(2);
    expect(h2[0]).toEqual(base[0]);
    expect(h2[1]).toMatchObject({ rating: 'partial', sessionId: 'sess1', slot: 2 });
    expect(latestRating(h2)).toBe('partial');
  });

  it('別セッションの同じ位置は上書きしない', () => {
    const h1 = applyRating([], 'bad', 'sess1', 0);
    const h2 = applyRating(h1, 'good', 'sess2', 0);
    expect(h2).toHaveLength(2);
  });
});
