import { getDB, newId } from './db';
import { isKnownLanguage } from './languages';
import { duplicateKey } from './normalize';
import type { RatingEntry, Sentence } from './types';

export const BACKUP_FORMAT = 'gogaku-drill-backup';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  sentences: Sentence[];
}

export class BackupFormatError extends Error {}

/** 書き出し用データを作る。APIキーなどの設定は含めない（学習データのみ）。 */
export async function buildBackup(now: Date = new Date()): Promise<BackupFile> {
  const db = await getDB();
  const sentences = await db.getAll('sentences');
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    sentences: sentences.map(cleanSentence),
  };
}

export async function exportJson(): Promise<string> {
  return JSON.stringify(await buildBackup(), null, 2);
}

export function backupFileName(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `gogaku-drill-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}

// ---- 検証 ----

const RATINGS = new Set(['good', 'partial', 'bad']);

function isDateString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && !Number.isNaN(Date.parse(v));
}

function fail(index: number, field: string): never {
  throw new BackupFormatError(`${index + 1}件目の「${field}」が不正です。`);
}

function validateSentence(raw: unknown, i: number): Sentence {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) fail(i, '文章データ');
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) fail(i, 'id');
  if (!isKnownLanguage(r.lang)) fail(i, '言語');
  if (typeof r.unit !== 'string') fail(i, '単元名');
  if (typeof r.original !== 'string' || !r.original.trim()) fail(i, '原文');
  if (typeof r.japanese !== 'string') fail(i, '日本語訳');
  if (typeof r.explanation !== 'string') fail(i, '解説');
  if (!Array.isArray(r.alternatives) || !r.alternatives.every((a) => typeof a === 'string'))
    fail(i, '別解');
  if (typeof r.needsReview !== 'boolean') fail(i, '要確認');
  if (r.reviewNote !== undefined && typeof r.reviewNote !== 'string') fail(i, '要確認の理由');
  if (!isDateString(r.createdAt)) fail(i, '登録日時');
  if (r.updatedAt !== undefined && !isDateString(r.updatedAt)) fail(i, '更新日時');
  if (!Array.isArray(r.history)) fail(i, '理解度の履歴');
  const history: RatingEntry[] = r.history.map((h) => {
    if (typeof h !== 'object' || h === null) fail(i, '理解度の履歴');
    const e = h as Record<string, unknown>;
    if (!isDateString(e.at) || typeof e.rating !== 'string' || !RATINGS.has(e.rating))
      fail(i, '理解度の履歴');
    if (e.sessionId !== undefined && typeof e.sessionId !== 'string') fail(i, '理解度の履歴');
    if (e.slot !== undefined && typeof e.slot !== 'number') fail(i, '理解度の履歴');
    const entry: RatingEntry = { at: e.at, rating: e.rating as RatingEntry['rating'] };
    if (typeof e.sessionId === 'string') entry.sessionId = e.sessionId;
    if (typeof e.slot === 'number') entry.slot = e.slot;
    return entry;
  });
  return cleanSentence({
    id: r.id,
    lang: r.lang,
    unit: r.unit,
    original: r.original,
    japanese: r.japanese,
    explanation: r.explanation,
    alternatives: r.alternatives as string[],
    needsReview: r.needsReview,
    reviewNote: r.reviewNote as string | undefined,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt as string | undefined,
    history,
  });
}

/** 余分なプロパティを落とした Sentence を作る */
function cleanSentence(s: Sentence): Sentence {
  const out: Sentence = {
    id: s.id,
    lang: s.lang,
    unit: s.unit,
    original: s.original,
    japanese: s.japanese,
    explanation: s.explanation,
    alternatives: [...s.alternatives],
    needsReview: s.needsReview,
    createdAt: s.createdAt,
    history: s.history.map((h) => ({ ...h })),
  };
  if (s.reviewNote) out.reviewNote = s.reviewNote;
  if (s.updatedAt) out.updatedAt = s.updatedAt;
  return out;
}

/** ファイルの中身を検証する。不正なら BackupFormatError を投げる（DBには触れない）。 */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupFormatError('JSONとして読み込めません。');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data))
    throw new BackupFormatError('このアプリの書き出しファイルではありません。');
  const d = data as Record<string, unknown>;
  if (d.format !== BACKUP_FORMAT) throw new BackupFormatError('このアプリの書き出しファイルではありません。');
  if (d.version !== BACKUP_VERSION)
    throw new BackupFormatError(`対応していないファイルのバージョンです（${String(d.version)}）。`);
  if (!Array.isArray(d.sentences)) throw new BackupFormatError('文章データがありません。');
  const sentences = d.sentences.map(validateSentence);
  const ids = new Set<string>();
  for (const s of sentences) {
    if (ids.has(s.id)) throw new BackupFormatError(`id が重複しています（${s.id}）。`);
    ids.add(s.id);
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: isDateString(d.exportedAt) ? d.exportedAt : '',
    sentences,
  };
}

export type ImportMode = 'replace' | 'merge';

export interface ImportResult {
  added: number;
  skipped: number;
  removed: number;
}

/**
 * 復元する。検証に失敗した場合は既存データを一切変更しない。
 * - replace: 既存の学習データを全て削除してからファイルの内容を入れる
 * - merge: 既存データに追加する。同じ言語で同じ原文（正規化後）はスキップする
 * どちらもファイル内の重複はスキップする。書き込みは1トランザクションで行う。
 */
export async function importBackup(text: string, mode: ImportMode): Promise<ImportResult> {
  const backup = parseBackup(text);
  const db = await getDB();
  const tx = db.transaction('sentences', 'readwrite');
  const store = tx.store;
  let removed = 0;
  const keys = new Set<string>();
  const ids = new Set<string>();
  if (mode === 'replace') {
    removed = await store.count();
    await store.clear();
  } else {
    for (const s of await store.getAll()) {
      keys.add(duplicateKey(s.lang, s.original));
      ids.add(s.id);
    }
  }
  let added = 0;
  let skipped = 0;
  for (const s of backup.sentences) {
    const key = duplicateKey(s.lang, s.original);
    if (keys.has(key)) {
      skipped++;
      continue;
    }
    keys.add(key);
    const item = ids.has(s.id) ? { ...s, id: newId() } : s;
    ids.add(item.id);
    await store.put(item);
    added++;
  }
  await tx.done;
  return { added, skipped, removed };
}
