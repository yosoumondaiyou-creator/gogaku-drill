import { describe, expect, it } from 'vitest';
import { duplicateKey, normalizeOriginal } from '../src/normalize';

describe('重複判定の正規化', () => {
  it('前後の空白・連続スペース・末尾のピリオドを無視する', () => {
    const base = normalizeOriginal('I have a pen.');
    expect(normalizeOriginal('  I have a pen.  ')).toBe(base);
    expect(normalizeOriginal('I  have   a pen')).toBe(base);
    expect(normalizeOriginal('I have a pen .')).toBe(base);
    expect(normalizeOriginal('I\u3000have a\npen.')).toBe(base);
  });

  it('大文字・小文字は区別する', () => {
    expect(normalizeOriginal('Kommen Sie morgen?')).not.toBe(normalizeOriginal('Kommen sie morgen?'));
  });

  it('ピリオド以外の記号は区別する', () => {
    expect(normalizeOriginal('Is it true?')).not.toBe(normalizeOriginal('Is it true'));
    expect(normalizeOriginal('Stop!')).not.toBe(normalizeOriginal('Stop'));
  });

  it('言語が違えば別のキー', () => {
    expect(duplicateKey('en', 'Hand.')).not.toBe(duplicateKey('de', 'Hand.'));
    expect(duplicateKey('de', 'Hand.')).toBe(duplicateKey('de', 'Hand'));
  });
});
