import { EXERCISE_LABELS, describeError, extractSentences, isAbortError, type ExerciseType, type HandwritingStatus } from '../claude';
import { addSentencesSkippingDuplicates, existingDuplicateKeys, getApiKey, getModel, newId, unitsForLanguage } from '../db';
import { LANGUAGES, getLanguage, languageName } from '../languages';
import { duplicateKey, tidyText } from '../normalize';
import { prepareImage, releaseImage, type PreparedImage } from '../image';
import { requestPersistence } from '../storage';
import type { Sentence } from '../types';
import { alertDialog, autoGrow, choose, clear, confirmDialog, h, header, linesToList, navigate, toast } from '../ui';

type PageStatus = 'pending' | 'running' | 'done' | 'error';

interface PageItem {
  img: PreparedImage;
  status: PageStatus;
  error?: string;
  count?: number;
  note?: string;
}

interface Draft {
  key: string;
  pageId: string;
  unit: string;
  original: string;
  japanese: string;
  explanation: string;
  alternatives: string[];
  needsReview: boolean;
  reviewNote: string;
  exerciseType: ExerciseType;
  aiCompleted: boolean;
  completionNote: string;
  handwriting: HandwritingStatus;
  correctionNote: string;
  japaneseSource: 'textbook' | 'generated';
}

interface ScanState {
  step: 'input' | 'process' | 'review';
  lang: string;
  unit: string;
  pages: PageItem[];
  grammar: PreparedImage[];
  drafts: Draft[];
  running: boolean;
  abort: AbortController | null;
  progress: string;
  preparing: number;
}

function initialState(): ScanState {
  return {
    step: 'input',
    lang: LANGUAGES[0].code,
    unit: '',
    pages: [],
    grammar: [],
    drafts: [],
    running: false,
    abort: null,
    progress: '',
    preparing: 0,
  };
}

let state: ScanState = initialState();
let rootEl: HTMLElement | null = null;

function resetState(): void {
  state.pages.forEach((p) => releaseImage(p.img));
  state.grammar.forEach(releaseImage);
  // 続けて読み取るときのために、言語と単元名は残す
  const { lang, unit } = state;
  state = { ...initialState(), lang, unit };
}

window.addEventListener('beforeunload', (e) => {
  if (state.running || (state.step === 'review' && state.drafts.length > 0)) {
    e.preventDefault();
    e.returnValue = '';
  }
});

export async function render(root: HTMLElement): Promise<void> {
  rootEl = root;
  await draw();
}

export async function beforeLeave(): Promise<boolean> {
  if (!state.running) return true;
  const ok = await confirmDialog('読み取りを中止しますか？', '読み取り中です。画面を移動すると、読み取りを中止します。', '中止して移動', true);
  if (ok) state.abort?.abort();
  return ok;
}

export function leave(): void {
  rootEl = null;
}

async function draw(): Promise<void> {
  if (!rootEl || !location.hash.startsWith('#/scan')) return;
  const page = h('div', { class: 'page scan' });
  page.appendChild(header('画像読み取り'));
  page.appendChild(stepper());
  if (state.step === 'input') page.appendChild(await inputStep());
  else if (state.step === 'process') page.appendChild(processStep());
  else page.appendChild(await reviewStep());
  if (!rootEl || !location.hash.startsWith('#/scan')) return;
  clear(rootEl);
  rootEl.appendChild(page);
}

function stepper(): HTMLElement {
  const steps: [ScanState['step'], string][] = [
    ['input', '1 画像を選ぶ'],
    ['process', '2 読み取り'],
    ['review', '3 確認・保存'],
  ];
  return h('ol', { class: 'stepper' }, steps.map(([k, label]) => h('li', { class: state.step === k ? 'active' : '' }, label)));
}

// ================= 1. 入力 =================

async function inputStep(): Promise<HTMLElement> {
  const wrap = h('div');
  const apiKey = await getApiKey();
  if (!apiKey) {
    wrap.appendChild(h('div', { class: 'notice' }, h('strong', null, 'APIキーが未設定です'), h('p', null, '画像読み取りには Claude API のキーが必要です。'), h('a', { class: 'btn small primary', href: '#/settings' }, '設定画面へ')));
  }
  if (!navigator.onLine) {
    wrap.appendChild(h('p', { class: 'notice subtle' }, 'オフラインです。画像読み取りにはインターネット接続が必要です。'));
  }

  // 言語
  const langGroup = h(
    'div',
    { class: 'segmented', role: 'radiogroup', 'aria-label': '言語' },
    LANGUAGES.map((l) =>
      h('label', { class: 'seg' },
        h('input', {
          type: 'radio',
          name: 'scan-lang',
          value: l.code,
          checked: state.lang === l.code,
          onchange: async () => {
            state.lang = l.code;
            await fillUnitOptions();
          },
        }),
        h('span', null, l.name),
      ),
    ),
  );

  // 単元
  const datalist = h('datalist', { id: 'unit-options' });
  const unitInput = h('input', {
    type: 'text',
    id: 'unit',
    list: 'unit-options',
    placeholder: '例: Unit 3 現在完了',
    value: state.unit,
    autocomplete: 'off',
    oninput: () => (state.unit = unitInput.value),
  });
  const unitChips = h('div', { class: 'chips' });
  async function fillUnitOptions() {
    const units = await unitsForLanguage(state.lang);
    clear(datalist);
    clear(unitChips);
    units.forEach((u) => datalist.appendChild(h('option', { value: u })));
    units.slice(0, 8).forEach((u) =>
      unitChips.appendChild(h('button', { type: 'button', class: 'chip', onclick: () => { unitInput.value = u; state.unit = u; } }, u)),
    );
  }
  await fillUnitOptions();

  const startBtn = h('button', {
    class: 'btn primary large',
    type: 'button',
    onclick: async () => {
      state.unit = unitInput.value.trim();
      if (!state.unit) return void alertDialog('単元名を入力してください', '単元名は、解答の検証（単元の学習項目に沿っているか）にも使います。');
      if (state.pages.length === 0) return void alertDialog('画像を追加してください', '読み取るページの画像を1枚以上追加してください。');
      if (state.preparing > 0) return void toast('画像を準備中です。少し待ってください。');
      if (!(await getApiKey())) {
        const go = await confirmDialog('APIキーが未設定です', '設定画面でAPIキーを入力してください。', '設定画面へ');
        if (go) navigate('#/settings');
        return;
      }
      state.step = 'process';
      await draw();
      void runPending();
    },
  }, '読み取りを開始');

  wrap.append(
    h('section', { class: 'card' },
      h('h2', null, '言語'), langGroup,
      h('h2', null, h('label', { for: 'unit' }, '単元名')),
      unitInput, datalist, unitChips,
      h('p', { class: 'help' }, '登録済みの単元から選ぶか、新しい単元名を入力します。'),
    ),
    imagePicker('読み取るページ', '複数枚まとめて追加できます。1枚ずつ順番に読み取ります。', () => state.pages.map((p) => p.img), async (files) => {
      for (const img of await prepareAll(files)) state.pages.push({ img, status: 'pending' });
    }, (id) => {
      const i = state.pages.findIndex((p) => p.img.id === id);
      if (i >= 0) { releaseImage(state.pages[i].img); state.pages.splice(i, 1); }
    }),
    imagePicker('文法解説ページ（任意）', 'この単元の文法解説ページを添付すると、解答が単元の学習項目に沿っているかの確認に使います。解説ページからは文を抽出しません。', () => state.grammar, async (files) => {
      state.grammar.push(...(await prepareAll(files)));
    }, (id) => {
      const i = state.grammar.findIndex((g) => g.id === id);
      if (i >= 0) { releaseImage(state.grammar[i]); state.grammar.splice(i, 1); }
    }),
    h('div', { class: 'bottom-actions' }, startBtn),
  );
  return wrap;
}

async function prepareAll(files: File[]): Promise<PreparedImage[]> {
  const out: PreparedImage[] = [];
  for (const f of files) {
    try {
      out.push(await prepareImage(f, newId()));
    } catch (e) {
      toast(`${f.name}: ${describeError(e)}`, 'error');
    }
  }
  return out;
}

function imagePicker(
  title: string,
  help: string,
  getImages: () => PreparedImage[],
  onAdd: (files: File[]) => Promise<void>,
  onRemove: (id: string) => void,
): HTMLElement {
  const grid = h('div', { class: 'thumbs' });
  const status = h('p', { class: 'help', 'aria-live': 'polite' });
  const drawThumbs = () => {
    clear(grid);
    getImages().forEach((img, i) =>
      grid.appendChild(
        h('figure', { class: 'thumb' },
          h('img', { src: img.previewUrl, alt: `${title} ${i + 1}` }),
          h('figcaption', null, `${i + 1}`),
          h('button', { class: 'thumb-remove', type: 'button', 'aria-label': `${i + 1}枚目を外す`, onclick: () => { onRemove(img.id); drawThumbs(); } }, '×'),
        ),
      ),
    );
  };
  drawThumbs();
  const handle = async (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    state.preparing++;
    status.textContent = `${files.length}枚の画像を圧縮しています…`;
    try {
      await onAdd(files);
    } finally {
      state.preparing--;
      status.textContent = '';
      drawThumbs();
    }
  };
  const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', onchange: () => void handle(camera) });
  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'visually-hidden', onchange: () => void handle(picker) });
  return h('section', { class: 'card' },
    h('h2', null, title),
    h('p', { class: 'help' }, help),
    h('div', { class: 'actions' },
      h('label', { class: 'btn' }, camera, '📷 カメラで撮影'),
      h('label', { class: 'btn' }, picker, '🖼 画像を選択'),
    ),
    status,
    grid,
  );
}

// ================= 2. 読み取り =================

function processStep(): HTMLElement {
  const total = state.pages.length;
  const done = state.pages.filter((p) => p.status === 'done').length;
  const failed = state.pages.filter((p) => p.status === 'error').length;
  const runningIdx = state.pages.findIndex((p) => p.status === 'running');

  const wrap = h('div');
  wrap.appendChild(
    h('section', { class: 'card' },
      h('p', null, `${languageName(state.lang)}・単元「${state.unit}」`),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(done) },
        h('div', { class: 'progress-bar', style: `width:${total ? (done / total) * 100 : 0}%` }),
      ),
      h('p', { class: 'progress-text', id: 'progress-text', 'aria-live': 'polite' },
        state.running
          ? `${runningIdx + 1} / ${total} 枚目を読み取り中… ${state.progress}`
          : `${done} / ${total} 枚完了${failed ? `（失敗 ${failed}枚）` : ''}`,
      ),
      state.running ? h('div', { class: 'spinner', 'aria-hidden': 'true' }) : null,
    ),
  );

  const list = h('ul', { class: 'page-list' });
  state.pages.forEach((p, i) => {
    const statusText =
      p.status === 'pending' ? '待機中' :
      p.status === 'running' ? '読み取り中…' :
      p.status === 'done' ? `完了（${p.count ?? 0}文）` : '失敗';
    list.appendChild(
      h('li', { class: `page-item ${p.status}` },
        h('img', { src: p.img.previewUrl, alt: `${i + 1}枚目` }),
        h('div', { class: 'page-info' },
          h('strong', null, `${i + 1}枚目`), ' ', h('span', { class: `status ${p.status}` }, statusText),
          p.error ? h('p', { class: 'error-text' }, p.error) : null,
          p.note ? h('p', { class: 'help' }, 'AIのメモ: ', p.note) : null,
          !state.running && (p.status === 'error' || p.status === 'done')
            ? h('button', {
                class: 'btn small',
                type: 'button',
                onclick: async () => {
                  if (p.status === 'done') {
                    const ok = await confirmDialog('読み取り直す', `${i + 1}枚目を読み取り直します。この画像から取り出した文（確認画面での編集を含む）は置き換わります。`, '読み取り直す');
                    if (!ok) return;
                    state.drafts = state.drafts.filter((d) => d.pageId !== p.img.id);
                  }
                  p.status = 'pending';
                  p.error = undefined;
                  void runPending();
                },
              }, p.status === 'error' ? 'この画像を再試行' : '読み取り直す')
            : null,
        ),
      ),
    );
  });
  wrap.appendChild(list);

  const actions = h('div', { class: 'bottom-actions' });
  if (state.running) {
    actions.appendChild(h('button', { class: 'btn danger large', type: 'button', onclick: () => state.abort?.abort() }, 'キャンセル'));
  } else {
    if (failed) {
      actions.appendChild(
        h('button', {
          class: 'btn large',
          type: 'button',
          onclick: () => {
            state.pages.forEach((p) => {
              if (p.status === 'error') { p.status = 'pending'; p.error = undefined; }
            });
            void runPending();
          },
        }, `失敗した${failed}枚を再試行`),
      );
    }
    actions.appendChild(
      h('button', {
        class: 'btn primary large',
        type: 'button',
        disabled: state.drafts.length === 0,
        onclick: async () => { state.step = 'review'; await draw(); },
      }, `確認画面へ（${state.drafts.length}文）`),
    );
    actions.appendChild(
      h('button', { class: 'btn plain', type: 'button', onclick: async () => { state.step = 'input'; await draw(); } }, '画像の選択に戻る'),
    );
  }
  wrap.appendChild(actions);
  return wrap;
}

async function runPending(): Promise<void> {
  if (state.running) return;
  const lang = getLanguage(state.lang);
  if (!lang) return;
  const apiKey = await getApiKey();
  const model = await getModel();
  state.running = true;
  const abort = new AbortController();
  state.abort = abort;
  try {
    for (const p of state.pages) {
      if (p.status !== 'pending') continue;
      if (abort.signal.aborted) break;
      p.status = 'running';
      state.progress = '';
      await draw();
      try {
        const result = await extractSentences({
          apiKey,
          model,
          lang,
          unit: state.unit,
          page: p.img.base64,
          grammarPages: state.grammar.map((g) => g.base64),
          signal: abort.signal,
          onProgress: ({ phase, chars }) => {
            state.progress = phase === 'thinking' ? '（AIが内容を確認しています）' : `（受信中 ${chars.toLocaleString()}文字）`;
            const el = document.getElementById('progress-text');
            const idx = state.pages.indexOf(p);
            if (el) el.textContent = `${idx + 1} / ${state.pages.length} 枚目を読み取り中… ${state.progress}`;
          },
        });
        p.status = 'done';
        p.count = result.sentences.length;
        p.note = result.pageNote || (result.sentences.length === 0 ? '抽出できる文が見つかりませんでした。' : '');
        for (const s of result.sentences) {
          state.drafts.push({
            key: newId(),
            pageId: p.img.id,
            unit: state.unit,
            original: s.original,
            japanese: s.japanese,
            explanation: s.explanation,
            alternatives: s.alternatives,
            needsReview: s.needsReview,
            reviewNote: s.reviewReason,
            exerciseType: s.exerciseType,
            aiCompleted: s.aiCompleted,
            completionNote: s.completionNote,
            handwriting: s.handwriting,
            correctionNote: s.correctionNote,
            japaneseSource: s.japaneseSource,
          });
        }
        // ページの順に並べ直す（読み取り直した場合のため）
        const order = new Map(state.pages.map((pg, i) => [pg.img.id, i]));
        state.drafts.sort((a, b) => order.get(a.pageId)! - order.get(b.pageId)!);
      } catch (e) {
        p.status = 'error';
        p.error = isAbortError(e) ? 'キャンセルしました。再試行できます。' : describeError(e);
        if (isAbortError(e)) break;
      }
    }
  } finally {
    // キャンセルで残った待機中の画像も再試行の対象にする
    state.pages.forEach((p) => {
      if (p.status === 'pending' && abort.signal.aborted) { p.status = 'error'; p.error = 'キャンセルしました。再試行できます。'; }
    });
    state.running = false;
    state.abort = null;
    state.progress = '';
    if (state.step === 'process') await draw();
  }
  const failed = state.pages.filter((p) => p.status === 'error').length;
  if (!abort.signal.aborted && failed === 0 && state.drafts.length > 0 && state.step === 'process' && rootEl) {
    state.step = 'review';
    await draw();
  }
}

// ================= 3. 確認・保存 =================

async function reviewStep(): Promise<HTMLElement> {
  const existing = await existingDuplicateKeys();
  const units = await unitsForLanguage(state.lang);
  const allUnits = Array.from(new Set([state.unit, ...units]));
  const wrap = h('div');
  const datalist = h('datalist', { id: 'review-units' }, allUnits.map((u) => h('option', { value: u })));
  wrap.appendChild(datalist);

  const flagged = state.drafts.filter((d) => d.needsReview).length;
  const corrected = state.drafts.filter((d) => d.handwriting === 'corrected').length;
  const completed = state.drafts.filter((d) => d.aiCompleted).length;
  wrap.appendChild(
    h('section', { class: 'card' },
      h('p', null, `${languageName(state.lang)}・${state.drafts.length}文を読み取りました。内容を確認・編集してから保存してください。`),
      h('div', { class: 'legend' },
        h('span', { class: 'badge completed' }, `AI補完 ${completed}`),
        h('span', { class: 'badge corrected' }, `手書き訂正 ${corrected}`),
        h('span', { class: 'badge review' }, `要確認 ${flagged}`),
      ),
      h('p', { class: 'help' }, '「要確認」の文は、一覧で解除するまで出題されません。'),
    ),
  );

  const cards = h('div', { class: 'draft-list' });
  const dupBadges = new Map<string, HTMLElement>();
  const saveBtn = h('button', { class: 'btn primary large', type: 'button' }, '保存');

  const computeDups = (): Map<string, 'existing' | 'batch' | null> => {
    const seen = new Set<string>();
    const out = new Map<string, 'existing' | 'batch' | null>();
    for (const d of state.drafts) {
      if (!d.original.trim()) { out.set(d.key, null); continue; }
      const k = duplicateKey(state.lang, d.original);
      if (existing.has(k)) out.set(d.key, 'existing');
      else if (seen.has(k)) out.set(d.key, 'batch');
      else { seen.add(k); out.set(d.key, null); }
    }
    return out;
  };
  const refresh = () => {
    const dups = computeDups();
    let saveable = 0;
    for (const d of state.drafts) {
      const dup = dups.get(d.key);
      const el = dupBadges.get(d.key);
      if (el) {
        el.textContent = dup === 'existing' ? '登録済みの文と重複（保存しません）' : dup === 'batch' ? '読み取り結果内で重複（保存しません）' : '';
        el.hidden = !dup;
        el.closest('.draft')?.classList.toggle('is-dup', !!dup);
      }
      if (!dup && d.original.trim()) saveable++;
    }
    const dupCount = state.drafts.length - saveable;
    saveBtn.textContent = `${saveable}件を保存${dupCount ? `（重複・空 ${dupCount}件は除く）` : ''}`;
    saveBtn.disabled = saveable === 0;
  };

  state.drafts.forEach((d, i) => cards.appendChild(draftCard(d, i, dupBadges, refresh, () => { void draw(); })));
  if (state.drafts.length === 0) cards.appendChild(h('p', { class: 'empty' }, '保存する文がありません。'));
  wrap.appendChild(cards);

  saveBtn.addEventListener('click', async () => {
    const dups = computeDups();
    const now = new Date().toISOString();
    const items: Sentence[] = state.drafts
      .filter((d) => !dups.get(d.key) && d.original.trim())
      .map((d) => {
        const s: Sentence = {
          id: newId(),
          lang: state.lang,
          unit: d.unit.trim() || state.unit,
          original: tidyText(d.original),
          japanese: d.japanese.trim(),
          explanation: d.explanation.trim(),
          alternatives: d.alternatives.map(tidyText).filter(Boolean),
          needsReview: d.needsReview,
          createdAt: now,
          history: [],
        };
        if (d.needsReview && d.reviewNote.trim()) s.reviewNote = d.reviewNote.trim();
        return s;
      });
    const skippedBefore = state.drafts.length - items.length;
    saveBtn.disabled = true;
    try {
      const r = await addSentencesSkippingDuplicates(items);
      void requestPersistence();
      const skipped = skippedBefore + r.skipped;
      resetState();
      const next = await choose<'home' | 'scan' | 'list'>({
        title: '保存しました',
        body: `${r.added}件を保存しました。${skipped ? `重複などで${skipped}件は保存しませんでした。` : ''}`,
        dismissValue: 'scan',
        vertical: true,
        buttons: [
          { label: '続けて読み取る', value: 'scan', kind: 'primary' },
          { label: '文章一覧を見る', value: 'list' },
          { label: 'ホームへ', value: 'home', kind: 'plain' },
        ],
      });
      if (next === 'scan') await draw();
      else navigate(next === 'list' ? '#/list' : '#/');
    } catch (e) {
      saveBtn.disabled = false;
      await alertDialog('保存できませんでした', describeError(e));
    }
  });

  wrap.appendChild(
    h('div', { class: 'bottom-actions sticky' },
      saveBtn,
      h('div', { class: 'actions' },
        h('button', { class: 'btn plain small', type: 'button', onclick: async () => { state.step = 'process'; await draw(); } }, '読み取り画面に戻る'),
        h('button', {
          class: 'btn plain small danger-text',
          type: 'button',
          onclick: async () => {
            if (!(await confirmDialog('読み取り結果を破棄', '読み取った文と選んだ画像を全て破棄します。よろしいですか？', '破棄する', true))) return;
            resetState();
            await draw();
          },
        }, '全て破棄'),
      ),
    ),
  );
  refresh();
  return wrap;
}

function draftCard(d: Draft, index: number, dupBadges: Map<string, HTMLElement>, refresh: () => void, redraw: () => void): HTMLElement {
  const dupBadge = h('p', { class: 'dup-badge', hidden: true });
  dupBadges.set(d.key, dupBadge);

  const ta = (value: string, rows: number, onInput: (v: string) => void, attrs: Record<string, unknown> = {}) =>
    autoGrow(h('textarea', { rows: String(rows), value, oninput: (e: Event) => onInput((e.target as HTMLTextAreaElement).value), ...attrs }));

  const reviewNote = h('input', { type: 'text', value: d.reviewNote, placeholder: '要確認の理由（任意）', oninput: (e: Event) => (d.reviewNote = (e.target as HTMLInputElement).value) });
  const reviewBox = h('input', {
    type: 'checkbox',
    checked: d.needsReview,
    onchange: (e: Event) => {
      d.needsReview = (e.target as HTMLInputElement).checked;
      card.classList.toggle('is-review', d.needsReview);
      reviewNote.hidden = !d.needsReview;
    },
  });
  reviewNote.hidden = !d.needsReview;

  const id = `d-${d.key}`;
  const card = h('article', { class: `draft card ${d.needsReview ? 'is-review' : ''} ${d.handwriting === 'corrected' ? 'is-corrected' : ''} ${d.aiCompleted ? 'is-completed' : ''}` },
    h('div', { class: 'draft-head' },
      h('span', { class: 'draft-num' }, `#${index + 1}`),
      h('span', { class: 'badge plain' }, EXERCISE_LABELS[d.exerciseType]),
      d.aiCompleted ? h('span', { class: 'badge completed' }, 'AI補完') : null,
      d.handwriting === 'corrected' ? h('span', { class: 'badge corrected' }, '手書き訂正') : null,
      d.handwriting === 'correct' ? h('span', { class: 'badge ok' }, '手書き正解') : null,
      d.needsReview ? h('span', { class: 'badge review' }, '要確認') : null,
      h('span', { class: 'badge plain' }, d.japaneseSource === 'textbook' ? '訳: テキスト' : '訳: AI生成'),
      h('button', {
        class: 'icon-btn delete',
        type: 'button',
        'aria-label': `#${index + 1}を削除`,
        onclick: () => {
          state.drafts = state.drafts.filter((x) => x.key !== d.key);
          dupBadges.delete(d.key);
          toast('削除しました');
          redraw();
        },
      }, '🗑'),
    ),
    dupBadge,
    d.completionNote && d.aiCompleted ? h('p', { class: 'note completed' }, 'AIが補った箇所: ', d.completionNote) : null,
    d.correctionNote && d.handwriting === 'corrected' ? h('p', { class: 'note corrected' }, '手書きの訂正: ', d.correctionNote) : null,
    d.needsReview && d.reviewNote ? h('p', { class: 'note review' }, '要確認の理由: ', d.reviewNote) : null,
    h('label', { for: `${id}-orig` }, '原文'),
    ta(d.original, 2, (v) => { d.original = v; refresh(); }, { id: `${id}-orig`, class: 'original', lang: state.lang, spellcheck: 'false', autocapitalize: 'off' }),
    h('label', { for: `${id}-ja` }, '日本語訳'),
    ta(d.japanese, 2, (v) => (d.japanese = v), { id: `${id}-ja`, lang: 'ja' }),
    h('label', { for: `${id}-exp` }, '解説'),
    ta(d.explanation, 3, (v) => (d.explanation = v), { id: `${id}-exp`, lang: 'ja' }),
    h('label', { for: `${id}-alt` }, '別解（1行に1つ）'),
    ta(d.alternatives.join('\n'), 1, (v) => (d.alternatives = linesToList(v)), { id: `${id}-alt`, lang: state.lang, spellcheck: 'false', autocapitalize: 'off' }),
    h('label', { for: `${id}-unit` }, '単元名'),
    h('input', { type: 'text', id: `${id}-unit`, list: 'review-units', value: d.unit, oninput: (e: Event) => (d.unit = (e.target as HTMLInputElement).value) }),
    h('label', { class: 'check' }, reviewBox, h('span', null, '要確認（解除するまで出題しない）')),
    reviewNote,
  );
  return card;
}
