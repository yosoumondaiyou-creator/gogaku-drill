import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { BackupFormatError, buildBackup, exportJson, importBackup, parseBackup } from '../src/backup';
import { closeDB, getAllSentences, getApiKey, putSentence, setSetting } from '../src/db';
import type { Sentence } from '../src/types';

function sentence(id: string, original: string, extra: Partial<Sentence> = {}): Sentence {
  return {
    id,
    lang: 'en',
    unit: 'Unit 1',
    original,
    japanese: `訳 ${id}`,
    explanation: `解説 ${id}`,
    alternatives: [],
    needsReview: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    history: [],
    ...extra,
  };
}

beforeEach(async () => {
  await closeDB();
  globalThis.indexedDB = new IDBFactory();
});

describe('書き出し', () => {
  it('全ての文章と履歴を書き出し、APIキーとモデル設定は含めない', async () => {
    await setSetting('apiKey', 'sk-ant-secret-123');
    await setSetting('model', 'claude-sonnet-5-5');
    const s1 = sentence('1', 'I have lived here for ten years.', {
      alternatives: ["I've lived here for ten years."],
      history: [{ at: '2026-02-01T00:00:00.000Z', rating: 'partial', sessionId: 'x', slot: 0 }],
    });
    const s2 = sentence('2', 'Ich wohne seit zehn Jahren hier.', { lang: 'de', needsReview: true, reviewNote: '手書きが不鮮明' });
    await putSentence(s1);
    await putSentence(s2);

    const json = await exportJson();
    expect(json).not.toContain('sk-ant-secret-123');
    expect(json).not.toContain('apiKey');
    const data = JSON.parse(json);
    expect(data.format).toBe('gogaku-drill-backup');
    expect(data.version).toBe(1);
    expect(Object.keys(data).sort()).toEqual(['exportedAt', 'format', 'sentences', 'version']);
    expect(data.sentences).toHaveLength(2);
    const byId = Object.fromEntries(data.sentences.map((s: Sentence) => [s.id, s]));
    expect(byId['1']).toEqual(s1);
    expect(byId['2']).toEqual(s2);
  });

  it('書き出したファイルを置き換えで復元すると元どおりになる（往復）', async () => {
    const items = [
      sentence('1', 'A.', { history: [{ at: '2026-02-01T00:00:00.000Z', rating: 'good' }] }),
      sentence('2', 'B.', { lang: 'de', unit: 'Lektion 2', alternatives: ['B!', 'BB.'] }),
      sentence('3', 'C.', { needsReview: true }),
    ];
    for (const s of items) await putSentence(s);
    const json = await exportJson();

    await closeDB();
    globalThis.indexedDB = new IDBFactory(); // 別端末を想定
    await putSentence(sentence('other', 'Something else.'));

    const result = await importBackup(json, 'replace');
    expect(result).toEqual({ added: 3, skipped: 0, removed: 1 });
    const restored = await getAllSentences();
    expect(restored.sort((a, b) => a.id.localeCompare(b.id))).toEqual(items);
  });
});

describe('復元：置き換え', () => {
  it('既存の学習データを全て削除してから入れる。APIキーは残る', async () => {
    await setSetting('apiKey', 'sk-ant-keep');
    await putSentence(sentence('old1', 'Old one.'));
    await putSentence(sentence('old2', 'Old two.'));
    const backup = JSON.stringify({
      format: 'gogaku-drill-backup',
      version: 1,
      exportedAt: '2026-03-01T00:00:00.000Z',
      sentences: [sentence('new1', 'New one.')],
    });
    const result = await importBackup(backup, 'replace');
    expect(result).toEqual({ added: 1, skipped: 0, removed: 2 });
    expect((await getAllSentences()).map((s) => s.id)).toEqual(['new1']);
    expect(await getApiKey()).toBe('sk-ant-keep');
  });
});

describe('復元：追加（重複はスキップ）', () => {
  it('既存と重複する文はスキップし、新しい文だけ追加する', async () => {
    await putSentence(sentence('e1', 'I am a student.'));
    await putSentence(sentence('e2', 'Ich bin Student.', { lang: 'de' }));
    const backup = JSON.stringify({
      format: 'gogaku-drill-backup',
      version: 1,
      exportedAt: '2026-03-01T00:00:00.000Z',
      sentences: [
        sentence('n1', '  I am  a student '), // 空白・ピリオド違いは重複
        sentence('n2', 'i am a student.'), // 大文字小文字は区別 → 追加
        sentence('n3', 'Ich bin Student.'), // 言語が違えば重複ではない → 追加
        sentence('n4', 'Ich bin Student.', { lang: 'de' }), // 重複
        sentence('n5', 'New sentence.'),
        sentence('n6', 'New sentence'), // ファイル内の重複
      ],
    });
    const result = await importBackup(backup, 'merge');
    expect(result).toEqual({ added: 3, skipped: 3, removed: 0 });
    const ids = (await getAllSentences()).map((s) => s.id).sort();
    expect(ids).toEqual(['e1', 'e2', 'n2', 'n3', 'n5']);
  });

  it('id が既存と衝突しても内容が別なら新しい id で追加する', async () => {
    await putSentence(sentence('same', 'Existing.'));
    const backup = JSON.stringify({
      format: 'gogaku-drill-backup',
      version: 1,
      exportedAt: '2026-03-01T00:00:00.000Z',
      sentences: [sentence('same', 'Different.')],
    });
    const result = await importBackup(backup, 'merge');
    expect(result.added).toBe(1);
    const all = await getAllSentences();
    expect(all).toHaveLength(2);
    expect(all.find((s) => s.original === 'Existing.')!.id).toBe('same');
    expect(all.find((s) => s.original === 'Different.')!.id).not.toBe('same');
  });

  it('同じファイルを2回追加しても増えない', async () => {
    await putSentence(sentence('1', 'One.'));
    await putSentence(sentence('2', 'Two.'));
    const json = await exportJson();
    const result = await importBackup(json, 'merge');
    expect(result).toEqual({ added: 0, skipped: 2, removed: 0 });
    expect(await getAllSentences()).toHaveLength(2);
  });
});

describe('不正なファイル', () => {
  const valid = () => ({
    format: 'gogaku-drill-backup',
    version: 1,
    exportedAt: '2026-03-01T00:00:00.000Z',
    sentences: [sentence('a', 'Valid.'), sentence('b', 'Also valid.')],
  });

  const cases: [string, string][] = [
    ['JSONでない', '{not json'],
    ['配列', '[]'],
    ['形式名が違う', JSON.stringify({ ...valid(), format: 'other-app' })],
    ['バージョンが違う', JSON.stringify({ ...valid(), version: 99 })],
    ['sentences がない', JSON.stringify({ format: 'gogaku-drill-backup', version: 1 })],
    ['未対応の言語', JSON.stringify({ ...valid(), sentences: [sentence('a', 'X.', { lang: 'xx' })] })],
    ['原文が空', JSON.stringify({ ...valid(), sentences: [sentence('a', '   ')] })],
    ['別解が文字列配列でない', JSON.stringify({ ...valid(), sentences: [{ ...sentence('a', 'X.'), alternatives: [1] }] })],
    ['要確認が真偽値でない', JSON.stringify({ ...valid(), sentences: [{ ...sentence('a', 'X.'), needsReview: 'yes' }] })],
    ['登録日時が不正', JSON.stringify({ ...valid(), sentences: [sentence('a', 'X.', { createdAt: 'yesterday' })] })],
    [
      '理解度が不正',
      JSON.stringify({ ...valid(), sentences: [{ ...sentence('a', 'X.'), history: [{ at: '2026-01-01T00:00:00Z', rating: 'great' }] }] }),
    ],
    ['id が重複', JSON.stringify({ ...valid(), sentences: [sentence('a', 'X.'), sentence('a', 'Y.')] })],
    // 2件目だけが壊れている：1件目も書き込まれてはいけない
    ['途中の1件だけ不正', JSON.stringify({ ...valid(), sentences: [sentence('ok', 'Fine.'), { id: 'bad' }] })],
  ];

  for (const [name, text] of cases) {
    for (const mode of ['replace', 'merge'] as const) {
      it(`${name}（${mode === 'replace' ? '置き換え' : '追加'}）は読み込まず、既存データを変更しない`, async () => {
        await putSentence(sentence('keep1', 'Keep me.'));
        await putSentence(sentence('keep2', 'Keep me too.'));
        const before = await getAllSentences();
        await expect(importBackup(text, mode)).rejects.toBeInstanceOf(BackupFormatError);
        expect(await getAllSentences()).toEqual(before);
      });
    }
  }

  it('parseBackup は正しいファイルを受け付ける', () => {
    expect(parseBackup(JSON.stringify(valid())).sentences).toHaveLength(2);
  });
});

it('buildBackup はデータが空でも有効なファイルを作る', async () => {
  const b = await buildBackup(new Date('2026-05-05T00:00:00.000Z'));
  expect(b).toEqual({ format: 'gogaku-drill-backup', version: 1, exportedAt: '2026-05-05T00:00:00.000Z', sentences: [] });
  expect(() => parseBackup(JSON.stringify(b))).not.toThrow();
});
