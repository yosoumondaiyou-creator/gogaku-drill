import { describe, expect, it } from 'vitest';
import { parseExtraction, supportsServerFallback } from '../src/claude';

describe('AIの応答の読み取り', () => {
  it('JSONを項目に変換し、空の原文や原文と同じ別解を除く', () => {
    const text = JSON.stringify({
      page_note: '',
      sentences: [
        {
          exercise_type: 'fill_in_blank', original: ' Er  ist nach Berlin gefahren. ', alternatives: ['Er ist nach Berlin gefahren.', 'Er ist nach Berlin gereist.'],
          japanese: '彼はベルリンへ行った。', japanese_source: 'generated', explanation: '解説', ai_completed: true, completion_note: 'ist を補った',
          handwriting: 'corrected', correction_note: 'hat → ist', needs_review: false, review_reason: '',
        },
        { exercise_type: 'example', original: '   ', alternatives: [], japanese: '', japanese_source: 'generated', explanation: '', ai_completed: false, completion_note: '', handwriting: 'none', correction_note: '', needs_review: false, review_reason: '' },
      ],
    });
    const r = parseExtraction(text);
    expect(r.sentences).toHaveLength(1);
    expect(r.sentences[0]).toMatchObject({
      original: 'Er ist nach Berlin gefahren.',
      alternatives: ['Er ist nach Berlin gereist.'],
      exerciseType: 'fill_in_blank',
      aiCompleted: true,
      handwriting: 'corrected',
    });
  });

  it('コードブロックで囲まれていても読める', () => {
    expect(parseExtraction('```json\n{"page_note":"x","sentences":[]}\n```').pageNote).toBe('x');
  });

  it('JSONでない応答はエラー', () => {
    expect(() => parseExtraction('すみません')).toThrow();
    expect(() => parseExtraction('{"foo":1}')).toThrow();
  });

  it('サーバー側フォールバックは対応モデルにだけ付ける', () => {
    expect(supportsServerFallback('claude-sonnet-5-5')).toBe(true);
    expect(supportsServerFallback('claude-opus-5-5')).toBe(true);
    expect(supportsServerFallback('claude-haiku-4-5')).toBe(false);
    expect(supportsServerFallback('claude-sonnet-4-6')).toBe(false);
  });
});
