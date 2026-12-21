import { getAllSentences, getSentence, getSetting, newId, putSentence, setSetting } from '../db';
import { LANGUAGES, languageName } from '../languages';
import { applyRating, eligibleSentences, pickNext } from '../picker';
import { RATING_LABELS, type Rating, type Sentence } from '../types';
import { choose, clear, h, header, navigate } from '../ui';

interface SessionItem {
  sentenceId: string;
  /** この出題位置で解答を表示したか（離れるときに理解度を尋ねる） */
  revealed: boolean;
  /** このセッション・この位置で記録した評価 */
  rating?: Rating;
}

interface Session {
  id: string;
  lang: string;
  units: string[];
  items: SessionItem[];
  index: number;
}

let session: Session | null = null;
let rootEl: HTMLElement | null = null;

export async function render(root: HTMLElement, path: string[]): Promise<void> {
  rootEl = root;
  if (path[0] === 'run' && session) await drawRun();
  else {
    session = null;
    await drawSetup();
  }
}

/** 解答を見た文から離れるときに理解度を尋ねる。false なら移動を取り消す */
async function askRatingIfNeeded(): Promise<boolean> {
  if (!session) return true;
  const item = session.items[session.index];
  if (!item || !item.revealed) return true;
  const result = await choose<Rating | 'skip' | 'cancel'>({
    title: '書けましたか？',
    body: item.rating ? `このセッションでの前回の評価:「${RATING_LABELS[item.rating]}」。選び直すと上書きします。` : undefined,
    dismissValue: 'cancel',
    vertical: true,
    buttons: [
      { label: '◯ 書けた', value: 'good', kind: 'good' },
      { label: '△ 一部間違えた', value: 'partial', kind: 'partial' },
      { label: '✕ 書けなかった', value: 'bad', kind: 'bad' },
      { label: '記録しない', value: 'skip', kind: 'plain' },
    ],
  });
  if (result === 'cancel') return false;
  if (result !== 'skip') {
    const s = await getSentence(item.sentenceId);
    if (s) {
      s.history = applyRating(s.history, result, session.id, session.index);
      await putSentence(s);
    }
    item.rating = result;
  }
  item.revealed = false;
  return true;
}

export async function beforeLeave(): Promise<boolean> {
  return askRatingIfNeeded();
}

export function leave(): void {
  // ホームなど別の画面に移ったらセッションを終了する
  session = null;
  rootEl = null;
}

// ================= 出題の設定 =================

async function drawSetup(): Promise<void> {
  if (!rootEl) return;
  const all = await getAllSentences();
  const last = (await getSetting<{ lang: string; units: string[] }>('lastQuiz')) ?? null;
  let lang = last?.lang && LANGUAGES.some((l) => l.code === last.lang) ? last.lang : LANGUAGES[0].code;
  // 前回の言語に文がなく、他の言語にあればそちらを選ぶ
  if (!all.some((s) => s.lang === lang)) lang = all[0]?.lang ?? lang;
  let selected = new Set<string>(last?.lang === lang ? last.units : []);

  const page = h('div', { class: 'page quiz-setup' });
  page.appendChild(header('ランダム出題'));
  const body = h('div');
  page.appendChild(body);
  if (!rootEl) return;
  clear(rootEl);
  rootEl.appendChild(page);

  const draw = () => {
    clear(body);
    const inLang = all.filter((s) => s.lang === lang);
    const unitStats = new Map<string, { total: number; review: number }>();
    for (const s of inLang) {
      const st = unitStats.get(s.unit) ?? { total: 0, review: 0 };
      st.total++;
      if (s.needsReview) st.review++;
      unitStats.set(s.unit, st);
    }
    const units = Array.from(unitStats.keys()).sort((a, b) => a.localeCompare(b, 'ja', { numeric: true }));
    selected = new Set([...selected].filter((u) => unitStats.has(u)));
    if (selected.size === 0) units.forEach((u) => selected.add(u));

    body.appendChild(
      h('section', { class: 'card' },
        h('h2', null, '言語'),
        h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '言語' },
          LANGUAGES.map((l) =>
            h('label', { class: 'seg' },
              h('input', { type: 'radio', name: 'quiz-lang', value: l.code, checked: l.code === lang, onchange: () => { lang = l.code; selected = new Set(); draw(); } }),
              h('span', null, `${l.name}（${all.filter((s) => s.lang === l.code).length}）`),
            ),
          ),
        ),
      ),
    );

    if (units.length === 0) {
      body.appendChild(
        h('section', { class: 'card empty-state' },
          h('p', null, `${languageName(lang)}の文はまだ登録されていません。`),
          h('p', null, 'テキストの写真を読み取って文を登録しましょう。'),
          h('a', { class: 'btn primary', href: '#/scan' }, '📷 画像読み取りへ'),
        ),
      );
      return;
    }

    const countEligible = () => eligibleSentences(all, lang, [...selected]).length;
    const startBtn = h('button', { class: 'btn primary large', type: 'button' });
    const status = h('p', { class: 'help' });
    const update = () => {
      const n = countEligible();
      startBtn.disabled = n === 0;
      startBtn.textContent = n ? `開始（対象 ${n}文）` : '対象の文がありません';
      status.textContent = n === 0 && selected.size > 0 ? '選んだ単元の文は全て「要確認」です。一覧で内容を確認して「要確認」を解除すると出題されます。' : '';
    };

    const unitList = h('div', { class: 'unit-list' },
      units.map((u) => {
        const st = unitStats.get(u)!;
        return h('label', { class: 'check unit' },
          h('input', { type: 'checkbox', checked: selected.has(u), onchange: (e: Event) => { (e.target as HTMLInputElement).checked ? selected.add(u) : selected.delete(u); update(); } }),
          h('span', { class: 'unit-name' }, u || '（単元名なし）'),
          h('span', { class: 'unit-count' }, `${st.total - st.review}文${st.review ? `（要確認 ${st.review}）` : ''}`),
        );
      }),
    );

    body.appendChild(
      h('section', { class: 'card' },
        h('div', { class: 'row-between' },
          h('h2', null, '単元（複数選択可）'),
          h('div', { class: 'actions tight' },
            h('button', { class: 'btn small plain', type: 'button', onclick: () => { units.forEach((u) => selected.add(u)); draw(); } }, '全て選択'),
            h('button', { class: 'btn small plain', type: 'button', onclick: () => { selected.clear(); unitList.querySelectorAll('input').forEach((i) => (i.checked = false)); update(); } }, '全て解除'),
          ),
        ),
        unitList,
        h('p', { class: 'help' }, '「要確認」の文は、解除するまで出題されません。'),
      ),
    );

    startBtn.addEventListener('click', async () => {
      const units = [...selected];
      await setSetting('lastQuiz', { lang, units });
      session = { id: newId(), lang, units, items: [], index: -1 };
      const ok = await drawNew();
      if (ok) navigate('#/quiz/run');
    });
    body.appendChild(h('div', { class: 'bottom-actions' }, status, startBtn));
    update();
  };
  draw();
}

// ================= 出題 =================

/** 新しい文を抽選してセッション末尾に追加する。対象がなければ false */
async function drawNew(): Promise<boolean> {
  if (!session) return false;
  const candidates = eligibleSentences(await getAllSentences(), session.lang, session.units);
  const prevId = session.items.length ? session.items[session.items.length - 1].sentenceId : null;
  const next = pickNext(candidates, prevId);
  if (!next) return false;
  session.items.push({ sentenceId: next.id, revealed: false });
  session.index = session.items.length - 1;
  return true;
}

async function drawRun(): Promise<void> {
  if (!rootEl || !session) return;
  const s = session;
  const item = s.items[s.index];
  const sentence: Sentence | undefined = item ? await getSentence(item.sentenceId) : undefined;

  const page = h('div', { class: 'page quiz-run' });
  page.appendChild(
    h('header', { class: 'topbar' },
      h('a', { class: 'back', href: '#/' }, '‹ ホームに戻る'),
      h('h1', null, `${s.index + 1}問目`),
      h('span', { class: 'back right muted' }, languageName(s.lang)),
    ),
  );

  if (!rootEl) return;
  if (!sentence) {
    page.appendChild(
      h('section', { class: 'card empty-state' },
        h('p', null, '出題できる文がありません。'),
        h('a', { class: 'btn primary', href: '#/scan' }, '📷 画像読み取りへ'),
      ),
    );
    clear(rootEl);
    rootEl.appendChild(page);
    return;
  }

  const answer = h('section', { class: 'card answer', hidden: !item.revealed, 'aria-live': 'polite' },
    h('h2', null, '原文'),
    h('p', { class: 'original big', lang: sentence.lang }, sentence.original),
    sentence.alternatives.length
      ? h('div', null, h('h3', null, '別解'), h('ul', { class: 'alts' }, sentence.alternatives.map((a) => h('li', { lang: sentence.lang }, a))))
      : null,
    sentence.explanation ? h('div', null, h('h3', null, '解説'), h('p', { class: 'explanation' }, sentence.explanation)) : null,
  );

  page.appendChild(
    h('section', { class: 'card question' },
      h('p', { class: 'unit-label' }, sentence.unit),
      h('p', { class: 'japanese', lang: 'ja' }, sentence.japanese || '（日本語訳がありません）'),
      item.rating ? h('p', { class: 'help' }, `このセッションでの評価: ${RATING_LABELS[item.rating]}`) : null,
    ),
  );
  page.appendChild(answer);

  const revealBtn = h('button', {
    class: 'btn primary large',
    type: 'button',
    disabled: item.revealed,
    onclick: () => {
      item.revealed = true;
      answer.hidden = false;
      revealBtn.disabled = true;
      revealBtn.textContent = '解答・解説を表示中';
      answer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
  }, item.revealed ? '解答・解説を表示中' : '解答・解説を確認する');

  const prevBtn = h('button', {
    class: 'btn large',
    type: 'button',
    disabled: s.index <= 0,
    onclick: async () => {
      if (!(await askRatingIfNeeded())) return;
      s.index = Math.max(0, s.index - 1);
      await drawRun();
    },
  }, '‹ 前の文');

  const nextBtn = h('button', {
    class: 'btn large',
    type: 'button',
    onclick: async () => {
      if (!(await askRatingIfNeeded())) return;
      if (s.index < s.items.length - 1) {
        s.index++;
      } else if (!(await drawNew())) {
        await choose({ title: '出題できる文がありません', body: '対象の文が削除されたか、「要確認」になっています。', dismissValue: undefined, buttons: [{ label: 'OK', value: undefined, kind: 'primary' }] });
      }
      await drawRun();
    },
  }, s.index < s.items.length - 1 ? '次の文 ›' : '次の文を出題 ›');

  page.appendChild(h('div', { class: 'quiz-controls' }, revealBtn, h('div', { class: 'row2' }, prevBtn, nextBtn)));
  if (!rootEl) return;
  clear(rootEl);
  rootEl.appendChild(page);
  window.scrollTo(0, 0);
}
