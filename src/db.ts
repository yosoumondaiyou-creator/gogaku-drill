import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Sentence } from './types';
import { duplicateKey } from './normalize';

interface AppDB extends DBSchema {
  sentences: {
    key: string;
    value: Sentence;
    indexes: { lang: string };
  };
  settings: {
    key: string;
    value: unknown;
  };
}

export const DB_NAME = 'gogaku-drill';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<AppDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<AppDB>> {
  if (!dbPromise) {
    dbPromise = openDB<AppDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const store = db.createObjectStore('sentences', { keyPath: 'id' });
        store.createIndex('lang', 'lang');
        db.createObjectStore('settings');
      },
    });
  }
  return dbPromise;
}

/** テスト用：接続を閉じて次回開き直す */
export async function closeDB(): Promise<void> {
  if (dbPromise) {
    (await dbPromise).close();
    dbPromise = null;
  }
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ---- 文章 ----

export async function getAllSentences(): Promise<Sentence[]> {
  const db = await getDB();
  const all = await db.getAll('sentences');
  return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

export async function getSentence(id: string): Promise<Sentence | undefined> {
  return (await getDB()).get('sentences', id);
}

export async function putSentence(sentence: Sentence): Promise<void> {
  await (await getDB()).put('sentences', sentence);
}

export async function deleteSentence(id: string): Promise<void> {
  await (await getDB()).delete('sentences', id);
}

/**
 * 重複を除いて複数の文を保存する（1トランザクション）。
 * 既存データ・同時に保存する文どうしの重複はスキップする。
 */
export async function addSentencesSkippingDuplicates(
  items: Sentence[],
): Promise<{ added: number; skipped: number }> {
  const db = await getDB();
  const tx = db.transaction('sentences', 'readwrite');
  const existing = await tx.store.getAll();
  const keys = new Set(existing.map((s) => duplicateKey(s.lang, s.original)));
  let added = 0;
  let skipped = 0;
  for (const item of items) {
    const key = duplicateKey(item.lang, item.original);
    if (keys.has(key)) {
      skipped++;
      continue;
    }
    keys.add(key);
    await tx.store.put(item);
    added++;
  }
  await tx.done;
  return { added, skipped };
}

export async function existingDuplicateKeys(): Promise<Set<string>> {
  const all = await (await getDB()).getAll('sentences');
  return new Set(all.map((s) => duplicateKey(s.lang, s.original)));
}

/** 言語ごとの単元名の一覧（登録が新しい順） */
export async function unitsForLanguage(lang: string): Promise<string[]> {
  const db = await getDB();
  const list = await db.getAllFromIndex('sentences', 'lang', lang);
  list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const seen = new Set<string>();
  const units: string[] = [];
  for (const s of list) {
    if (!seen.has(s.unit)) {
      seen.add(s.unit);
      units.push(s.unit);
    }
  }
  return units;
}

export async function countByLanguage(): Promise<Record<string, number>> {
  const all = await (await getDB()).getAll('sentences');
  const counts: Record<string, number> = {};
  for (const s of all) counts[s.lang] = (counts[s.lang] ?? 0) + 1;
  return counts;
}

// ---- 設定 ----

export const DEFAULT_MODEL = 'claude-sonnet-5-5';

export async function getSetting<T>(key: string): Promise<T | undefined> {
  return (await (await getDB()).get('settings', key)) as T | undefined;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await getDB()).put('settings', value, key);
}

export async function deleteSetting(key: string): Promise<void> {
  await (await getDB()).delete('settings', key);
}

export async function getApiKey(): Promise<string> {
  return (await getSetting<string>('apiKey')) ?? '';
}

export async function getModel(): Promise<string> {
  const m = await getSetting<string>('model');
  return m && m.trim() ? m.trim() : DEFAULT_MODEL;
}
