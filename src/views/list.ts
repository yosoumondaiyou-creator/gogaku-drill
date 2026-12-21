import { deleteSentence, getAllSentences, putSentence } from '../db';
import { LANGUAGES, languageName } from '../languages';
import { duplicateKey, tidyText } from '../normalize';
import { latestRating } from '../picker';
import { RATING_LABELS, RATING_MARKS, type Rating, type Sentence } from '../types';
import { alertDialog, autoGrow, clear, confirmDialog, formatDate, formatDateTime, h, header, linesToList, sheet, toast } from '../ui';

type RatingFilter = 'all' | 'unseen' | Rating;
type ReviewFilter = 'all' | 'review' | 'ok';

const filters = {
  lang: 'all',
  unit: 'all',
  review: 'all' as ReviewFilter,
  rating: 'all' as RatingFilter,
  q: '',
};

const PAGE_SIZE = 100;
let limit = PAGE_SIZE;
let rootEl: HTMLElement | null = null;

export async function render(root: HTMLElement): Promise<void> {
  rootEl = root;
  limit = PAGE_SIZE;
  await draw();
}

export function leave(): void {
  rootEl = null;
}

function matches(s: Sentence): boolean {
  if (filters.lang !== 'all' && s.lang !== filters.lang) return false;
  if (filters.unit !== 'all' && s.unit !== filters.unit) return false;
  if (filters.review === 'review' && !s.needsReview) return false;
  if (filters.review === 'ok' && s.needsReview) return false;
  if (filters.rating !== 'all') {
    const r = latestRating(s.history);
    if (filters.rating === 'unseen' ? r !== null : r !== filters.rating) return false;
  }
  const q = filters.q.trim().toLowerCase();
  if (q) {
    const hay = [s.original, s.japanese, s.explanation, s.unit, s.reviewNote ?? '', ...s.alternatives].join('\n').toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

async function draw(): Promise<void> {
  if (!rootEl) return;
  const all = await getAllSentences();
  const page = h('div', { class: 'page list' });
  page.appendChild(header('文章一覧'));

  const unitsInLang = Array.from(new Set(all.filter((s) => filters.lang === 'all' || s.lang === filters.lang).map((s) => s.unit))).sort((a, b) =>
    a.localeCompare(b, 'ja', { numeric: true }),
  );
  if (filters.unit !== 'all' && !unitsInLang.includes(filters.unit)) filters.unit = 'all';

  const select = (label: string, value: string, options: [string, string][], onChange: (v: string) => void) =>
    h('label', { class: 'filter' },
      h('span', null, label),
      h('select', { onchange: (e: Event) => onChange((e.target as HTMLSelectElement).value) },
        options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)),
      ),
    );

  const search = h('input', {
    type: 'search',
    placeholder: 'キーワード検索（原文・訳・解説）',
    value: filters.q,
    'aria-label': 'キーワード検索',
  });
  let timer: number | undefined;
  search.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      filters.q = search.value;
      limit = PAGE_SIZE;
      drawResults();
    }, 200);
  });

  page.appendChild(
    h('section', { class: 'card filters' },
      search,
      h('div', { class: 'filter-grid' },
        select('言語', filters.lang, [['all', 'すべて'], ...LANGUAGES.map((l) => [l.code, l.name] as [string, string])], (v) => { filters.lang = v; filters.unit = 'all'; limit = PAGE_SIZE; void draw(); }),
        select('単元', filters.unit, [['all', 'すべて'], ...unitsInLang.map((u) => [u, u || '（なし）'] as [string, string])], (v) => { filters.unit = v; limit = PAGE_SIZE; drawResults(); }),
        select('要確認', filters.review, [['all', 'すべて'], ['review', '要確認のみ'], ['ok', '要確認以外']], (v) => { filters.review = v as ReviewFilter; limit = PAGE_SIZE; drawResults(); }),
        select('直近の理解度', filters.rating, [['all', 'すべて'], ['unseen', '未出題'], ['bad', '書けなかった'], ['partial', '一部間違えた'], ['good', '書けた']], (v) => { filters.rating = v as RatingFilter; limit = PAGE_SIZE; drawResults(); }),
      ),
    ),
  );

  const results = h('div', { class: 'results' });
  page.appendChild(results);

  function drawResults() {
    clear(results);
    const filtered = all.filter(matches);
    results.appendChild(h('p', { class: 'muted result-count' }, `${filtered.length}件${filtered.length !== all.length ? ` / 全${all.length}件` : ''}`));
    if (all.length === 0) {
      results.appendChild(
        h('section', { class: 'card empty-state' },
          h('p', null, 'まだ文が登録されていません。'),
          h('a', { class: 'btn primary', href: '#/scan' }, '📷 画像読み取りへ'),
        ),
      );
      return;
    }
    const ul = h('ul', { class: 'sentence-list' });
    filtered.slice(0, limit).forEach((s) => ul.appendChild(sentenceRow(s, all, () => void draw())));
    results.appendChild(ul);
    if (filtered.length > limit) {
      results.appendChild(h('button', { class: 'btn plain', type: 'button', onclick: () => { limit += PAGE_SIZE; drawResults(); } }, `さらに表示（残り${filtered.length - limit}件）`));
    }
  }
  drawResults();

  if (!rootEl) return;
  clear(rootEl);
  rootEl.appendChild(page);
}

function trend(s: Sentence, max = 12): HTMLElement {
  const sorted = s.history.slice().sort((a, b) => (a.at < b.at ? -1 : 1));
  const shown = sorted.slice(-max);
  return h('span', { class: 'trend', 'aria-label': `理解度の推移: ${shown.map((e) => RATING_LABELS[e.rating]).join('、') || '未出題'}` },
    sorted.length > max ? h('span', { class: 'muted' }, '…') : null,
    shown.map((e) => h('span', { class: `mark ${e.rating}`, title: `${formatDateTime(e.at)} ${RATING_LABELS[e.rating]}` }, RATING_MARKS[e.rating])),
  );
}

function sentenceRow(s: Sentence, all: Sentence[], onChange: () => void): HTMLElement {
  const latest = latestRating(s.history);
  return h('li', { class: `sentence-row ${s.needsReview ? 'is-review' : ''}` },
    h('button', { class: 'row-main', type: 'button', onclick: () => openEditor(s, all, onChange) },
      h('span', { class: 'row-meta' },
        h('span', { class: 'badge plain' }, languageName(s.lang)),
        h('span', { class: 'unit-name' }, s.unit),
        s.needsReview ? h('span', { class: 'badge review' }, '要確認') : null,
      ),
      h('span', { class: 'row-original', lang: s.lang }, s.original),
      h('span', { class: 'row-japanese' }, s.japanese),
      h('span', { class: 'row-meta' },
        h('span', { class: `latest ${latest ?? 'unseen'}` }, latest ? `直近: ${RATING_LABELS[latest]}` : '未出題'),
        trend(s),
      ),
    ),
    s.needsReview
      ? h('button', {
          class: 'btn small',
          type: 'button',
          onclick: async () => {
            s.needsReview = false;
            delete s.reviewNote;
            s.updatedAt = new Date().toISOString();
            await putSentence(s);
            toast('「要確認」を解除しました');
            onChange();
          },
        }, '要確認を解除')
      : null,
  );
}

function openEditor(s: Sentence, all: Sentence[], onChange: () => void): void {
  const draft = { ...s, alternatives: [...s.alternatives] };
  const units = Array.from(new Set(all.filter((x) => x.lang === s.lang).map((x) => x.unit)));
  const ta = (value: string, onInput: (v: string) => void, attrs: Record<string, unknown> = {}) =>
    autoGrow(h('textarea', { rows: '2', value, oninput: (e: Event) => onInput((e.target as HTMLTextAreaElement).value), ...attrs }));

  const reviewNote = h('input', { type: 'text', value: draft.reviewNote ?? '', placeholder: '要確認の理由（任意）', oninput: (e: Event) => (draft.reviewNote = (e.target as HTMLInputElement).value) });
  reviewNote.hidden = !draft.needsReview;

  const history = s.history.slice().sort((a, b) => (a.at < b.at ? 1 : -1));
  const content = h('div', { class: 'editor' },
    h('p', { class: 'muted' }, `${languageName(s.lang)}・登録 ${formatDateTime(s.createdAt)}${s.updatedAt ? `・更新 ${formatDateTime(s.updatedAt)}` : ''}`),
    h('label', null, '単元名'),
    h('input', { type: 'text', list: 'edit-units', value: draft.unit, oninput: (e: Event) => (draft.unit = (e.target as HTMLInputElement).value) }),
    h('datalist', { id: 'edit-units' }, units.map((u) => h('option', { value: u }))),
    h('label', null, '原文'),
    ta(draft.original, (v) => (draft.original = v), { class: 'original', lang: s.lang, spellcheck: 'false', autocapitalize: 'off' }),
    h('label', null, '日本語訳'),
    ta(draft.japanese, (v) => (draft.japanese = v), { lang: 'ja' }),
    h('label', null, '解説'),
    ta(draft.explanation, (v) => (draft.explanation = v), { lang: 'ja', rows: '3' }),
    h('label', null, '別解（1行に1つ）'),
    ta(draft.alternatives.join('\n'), (v) => (draft.alternatives = linesToList(v)), { lang: s.lang, spellcheck: 'false', autocapitalize: 'off' }),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: draft.needsReview, onchange: (e: Event) => { draft.needsReview = (e.target as HTMLInputElement).checked; reviewNote.hidden = !draft.needsReview; } }),
      h('span', null, '要確認（チェックを外すと出題対象になります）'),
    ),
    reviewNote,
    h('h3', null, '理解度の推移'),
    history.length
      ? h('div', null,
          h('p', null, trend(s, 30)),
          h('ul', { class: 'history' }, history.map((e) => h('li', null, h('span', { class: `mark ${e.rating}` }, RATING_MARKS[e.rating]), ` ${RATING_LABELS[e.rating]}`, h('span', { class: 'muted' }, ` ${formatDateTime(e.at)}`)))),
          h('p', { class: 'help' }, summary(s)),
        )
      : h('p', { class: 'muted' }, 'まだ出題されていません。'),
    h('div', { class: 'actions' },
      h('button', {
        class: 'btn primary',
        type: 'button',
        onclick: async () => {
          const original = tidyText(draft.original);
          if (!original) return void alertDialog('原文が空です', '原文を入力してください。');
          const key = duplicateKey(s.lang, original);
          const dup = (await getAllSentences()).find((x) => x.id !== s.id && duplicateKey(x.lang, x.original) === key);
          if (dup) return void alertDialog('重複しています', `同じ原文がすでに登録されています（単元「${dup.unit}」）。`);
          const updated: Sentence = {
            ...s,
            unit: draft.unit.trim(),
            original,
            japanese: draft.japanese.trim(),
            explanation: draft.explanation.trim(),
            alternatives: draft.alternatives.map(tidyText).filter(Boolean),
            needsReview: draft.needsReview,
            updatedAt: new Date().toISOString(),
          };
          if (draft.needsReview && draft.reviewNote?.trim()) updated.reviewNote = draft.reviewNote.trim();
          else delete updated.reviewNote;
          await putSentence(updated);
          toast('保存しました');
          ed.close();
        },
      }, '保存'),
      h('button', {
        class: 'btn danger',
        type: 'button',
        onclick: async () => {
          const ok = await confirmDialog('この文を削除しますか？', h('div', null, h('p', { lang: s.lang }, s.original), h('p', null, '理解度の履歴も削除され、元に戻せません。')), '削除する', true);
          if (!ok) return;
          await deleteSentence(s.id);
          toast('削除しました');
          ed.close();
        },
      }, '削除'),
    ),
  );
  const ed = sheet('文の編集', content, onChange);
}

function summary(s: Sentence): string {
  const c = { good: 0, partial: 0, bad: 0 };
  s.history.forEach((e) => c[e.rating]++);
  return `出題 ${s.history.length}回（書けた ${c.good}・一部間違えた ${c.partial}・書けなかった ${c.bad}）。最終 ${formatDate(s.history.reduce((a, b) => (a.at > b.at ? a : b)).at)}`;
}
